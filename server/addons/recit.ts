import { L } from '../i18n';
// Module « Récit » : raconte une recherche dans l'ordre du temps, en chapitres.
// Le récit ne s'appuie que sur les liens vérifiés de la recherche : chaque chapitre cite ses liens,
// et un chapitre sans lien valide est retiré. Le résultat est gardé sur l'ordinateur (un appel par recherche).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ModelRef, RunState } from '../../shared/types';
import { HOME } from '../config';
import { HttpError } from '../http';
import { callJson, type TokenUsage } from '../llm';

export interface Chapter {
  title: string;
  from: number | null; // année
  to: number | null;
  text: string;
  claims: string[]; // identifiants des liens cités
  actors: string[]; // calculés à partir des liens
}

export interface Story {
  runId: string;
  hash: string; // empreinte des liens utilisés : un récit périmé se voit
  model: string;
  createdAt: number;
  title: string;
  chapters: Chapter[];
}

const DIR = path.join(HOME, 'recits');
const ID = /^[a-z0-9-]{4,64}$/;
const MAX_CLAIMS = 160;

const StoryOut = z.object({
  title: z.string(),
  chapters: z.array(
    z.object({
      title: z.string(),
      from: z.number().nullable(),
      to: z.number().nullable(),
      text: z.string(),
      claims: z.array(z.string()),
    }),
  ),
});

const SYSTEM = `Tu écris le récit d'une recherche, en français, pour un public curieux (une classe, un lecteur pressé).
Règles strictes :
- Tu n'utilises QUE les liens fournis. Aucun fait, aucune date, aucun chiffre qui n'y figure pas.
- Chaque chapitre cite les identifiants des liens sur lesquels il s'appuie (champ "claims", 1 à 12 identifiants existants).
- Ordre chronologique. De 4 à 9 chapitres. Le premier présente les acteurs de départ (fondation, rôle) si les liens le permettent.
- Ton sobre et humain, pas romancé : on explique l'enchaînement des faits et leurs conséquences, sans adjectifs dramatiques ni jugement.
- Chaque chapitre : un titre court (6 mots au plus), 2 à 4 phrases courtes. "from" et "to" sont des années (null si inconnues).
- Un lien de niveau "mention" se dit avec prudence (« selon une source », « serait »).
- Réponds uniquement avec le JSON : {"title": string, "chapters": [{"title", "from", "to", "text", "claims"}]}`;

function year(d: string | null | undefined): number | null {
  const m = d?.match(/^(-?\d{1,4})/);
  return m ? Number(m[1]) : null;
}

// Les liens retenus pour le récit : confirmés et mentions, datés d'abord.
export function storyClaims(run: RunState) {
  return run.claims
    .filter((c) => c.status === 'confirmee' || c.status === 'mention')
    .sort((x, y) => (year(x.eventDate) ?? 99999) - (year(y.eventDate) ?? 99999))
    .slice(0, MAX_CLAIMS);
}

export function storyHash(run: RunState): string {
  return crypto.createHash('sha256').update(storyClaims(run).map((c) => c.id).join(',')).digest('hex').slice(0, 16);
}

function promptOf(run: RunState): string {
  const actors = new Map(run.actors.map((a) => [a.id, a]));
  const claims = storyClaims(run);
  const used = new Set(claims.flatMap((c) => [c.a, c.b]));
  const who = [...used]
    .map((id) => actors.get(id))
    .filter((a) => !!a)
    .map((a) => {
      const i = a!.info;
      const bits = [i?.description, i?.founded ? `fondé en ${i.founded}` : null, a!.country].filter(Boolean).join(', ');
      return `- ${a!.name}${bits ? ` (${bits})` : ''}`;
    })
    .join('\n');
  const lines = claims
    .map((c) => `${c.id} | ${c.eventDate ?? 's. d.'} | ${actors.get(c.a)?.name ?? c.a} — ${c.label} — ${actors.get(c.b)?.name ?? c.b} | ${c.level}${c.status === 'mention' ? ', mention' : ''} | ${c.summary}`)
    .join('\n');
  return `Question de la recherche : ${run.question}\n\nActeurs :\n${who}\n\nLiens (id | date | lien | niveau | résumé) :\n${lines}`;
}

// Nettoie la réponse du modèle : seuls restent les liens qui existent, et les chapitres qui en citent.
export function coerceStory(data: unknown, run: RunState): Pick<Story, 'title' | 'chapters'> {
  const parsed = StoryOut.safeParse(data);
  if (!parsed.success) throw new HttpError(502, L('Le modèle a rendu un récit illisible.', 'The model returned an unreadable story.'));
  const byId = new Map(storyClaims(run).map((c) => [c.id, c]));
  const yr = (n: number | null) => (n !== null && Number.isInteger(n) && n > -3000 && n < 2200 ? n : null);
  const chapters = parsed.data.chapters
    .map((ch) => {
      const claims = [...new Set(ch.claims)].filter((id) => byId.has(id)).slice(0, 12);
      const actors = [...new Set(claims.flatMap((id) => [byId.get(id)!.a, byId.get(id)!.b]))];
      return { title: ch.title.trim().slice(0, 80), from: yr(ch.from), to: yr(ch.to), text: ch.text.trim().slice(0, 900), claims, actors };
    })
    .filter((ch) => ch.claims.length && ch.title && ch.text)
    .slice(0, 9);
  if (!chapters.length) throw new HttpError(502, L('Le modèle n’a cité aucun lien de la recherche : récit refusé.', 'The model cited no link from the search: story refused.'));
  return { title: parsed.data.title.trim().slice(0, 120) || run.question, chapters };
}

function file(runId: string): string {
  if (!ID.test(runId)) throw new HttpError(400, L('Identifiant invalide', 'Invalid id'));
  return path.join(DIR, `${runId}.json`);
}

export function savedStory(runId: string): Story | null {
  try {
    return JSON.parse(fs.readFileSync(file(runId), 'utf8')) as Story;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

export async function writeStory(run: RunState, ref: ModelRef, label: string): Promise<{ story: Story; usage: TokenUsage }> {
  if (run.status === 'en_cours') throw new HttpError(409, L('Attendez la fin de la recherche.', 'Wait for the search to end.'));
  if (!storyClaims(run).length) throw new HttpError(422, L('Aucun lien vérifié à raconter.', 'No verified link to tell.'));
  const { data, usage } = await callJson(ref, { system: SYSTEM, user: promptOf(run), schema: StoryOut, effort: 'medium' });
  const story: Story = { runId: run.id, hash: storyHash(run), model: label, createdAt: Date.now(), ...coerceStory(data, run) };
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(run.id), JSON.stringify(story), { mode: 0o600 });
  return { story, usage };
}
