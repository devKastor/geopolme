import { app, actorName } from '../app';
import { clear, h } from '../dom';
import { pairKey } from '../model';
import { yearOf } from './chronologie';
import type { AddonContext, AddonModule, Why } from './types';

// Récit : la recherche racontée dans l'ordre du temps, chapitre par chapitre.
// L'encart reste petit, en haut de la carte : la carte garde toute sa place.
// À chaque chapitre, la carte se dessine jusqu'à sa date et ses liens s'allument.

interface Chapter {
  title: string;
  from: number | null;
  to: number | null;
  text: string;
  claims: string[];
  actors: string[];
}
interface Story {
  runId: string;
  model: string;
  title: string;
  chapters: Chapter[];
}
interface Answer {
  story: Story | null;
  stale: boolean;
}

function years(ch: Chapter): string {
  if (ch.from === null && ch.to === null) return '';
  if (ch.from === null || ch.to === null || ch.from === ch.to) return String(ch.from ?? ch.to);
  return `${ch.from} – ${ch.to}`;
}

// Fin du chapitre : sa dernière année citée (ou celle des liens qu'il cite).
export function chapterEnd(ch: Chapter, claimYears: Map<string, number>): number | null {
  const ys = ch.claims.map((id) => claimYears.get(id)).filter((y): y is number => y !== undefined);
  if (ch.to !== null) ys.push(ch.to);
  return ys.length ? Math.max(...ys) : null;
}

export const recit: AddonModule = {
  manifest: {
    id: 'recit',
    name: 'Récit',
    description: 'Raconte la recherche dans l’ordre du temps, en chapitres courts. Chaque chapitre allume ses liens sur la carte. Le récit est écrit par votre modèle « chef », à partir des seuls liens vérifiés.',
    author: 'GeopolMe',
    version: '0.1.0',
    apiVersion: 1,
    tags: ['récit', 'histoire', 'enseignement'],
    network: [{ host: 'votre fournisseur d’IA', why: 'écrire le récit (une fois par recherche, gardé ensuite sur l’ordinateur)' }],
  },
  activate(ctx: AddonContext) {
    let runId: string | null = null;
    let story: Story | null = null;
    let stale = false;
    let busy = false;
    let error = '';
    let index = -1; // -1 : la page de garde
    let root: HTMLElement | null = null;

    const reset = () => {
      ctx.focus(null);
      ctx.setYears(null);
      ctx.playing(false);
    };

    const load = async (id: string) => {
      busy = true;
      error = '';
      draw();
      try {
        const a = await ctx.get<Answer>(id);
        if (runId !== id) return;
        story = a.story;
        stale = a.stale;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      busy = false;
      draw();
    };

    const write = async () => {
      const id = runId;
      if (!id) return;
      busy = true;
      error = '';
      draw();
      try {
        const a = await ctx.post<Answer>(id);
        if (runId !== id) return;
        story = a.story;
        stale = false;
        go(0);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      busy = false;
      draw();
    };

    const go = (i: number) => {
      if (!story || !app.run) return;
      index = Math.max(-1, Math.min(i, story.chapters.length - 1));
      if (index < 0) {
        reset();
        ctx.frame(app.run.actors.map((a) => a.id));
      } else {
        const ch = story.chapters[index];
        const claimYears = new Map<string, number>();
        for (const c of app.run.claims) {
          const y = yearOf(c.eventDate);
          if (y !== null) claimYears.set(c.id, Math.floor(y));
        }
        const end = chapterEnd(ch, claimYears);
        const start = Math.min(...claimYears.values());
        // La carte se dessine au fil du récit : tout ce qui précède la fin du chapitre reste, le chapitre s'allume.
        ctx.playing(true);
        ctx.setYears(end !== null && Number.isFinite(start) ? [Math.min(start, end), end] : null);
        ctx.focus(ch.claims);
        ctx.frame(ch.actors);
      }
      draw();
    };

    function draw(): void {
      if (!root) return;
      clear(root);
      const run = app.run;
      if (!run) return;
      root.classList.toggle('open', index >= 0);
      if (run.status === 'en_cours' && app.mode !== 'replay') {
        root.append(h('p', { class: 'small muted' }, 'Le récit s’écrira à la fin de la recherche.'));
        return;
      }
      if (!story) {
        const n = run.claims.filter((c) => c.status === 'confirmee' || c.status === 'mention').length;
        const chef = app.server?.team?.chef ? `${app.server.team.chef.model}` : 'votre modèle « chef »';
        root.append(
          h('div', { class: 'story-head' }, h('strong', null, 'Récit'), h('span', { class: 'tiny' }, `${n} lien(s) vérifié(s)`)),
          h('p', { class: 'small muted' }, `${chef} raconte cette recherche en chapitres, dans l’ordre du temps, à partir des seuls liens vérifiés. Un seul appel, quelques cents sur votre compte. Le récit est gardé ensuite.`),
          h('button', { type: 'button', class: 'btn primary small', disabled: busy || !n, onclick: () => void write() }, busy ? 'Écriture du récit…' : 'Écrire le récit'),
        );
      } else {
        const chs = story.chapters;
        const ch = index >= 0 ? chs[index] : null;
        root.append(
          h(
            'div',
            { class: 'story-head' },
            h('strong', null, ch ? ch.title : story.title),
            h('span', { class: 'tiny' }, ch ? [years(ch), `${index + 1} / ${chs.length}`].filter(Boolean).join(' · ') : `${chs.length} chapitres · ${story.model}`),
          ),
        );
        if (ch) {
          root.append(h('p', { class: 'story-text' }, ch.text));
          root.append(
            h(
              'div',
              { class: 'story-actors' },
              ...ch.actors.slice(0, 8).map((id) => h('button', { type: 'button', class: 'chip', onclick: () => ctx.select({ kind: 'actor', id }) }, actorName(id))),
              h('button', { type: 'button', class: 'chip example', title: 'Voir les sources du premier lien', onclick: () => {
                const c = app.run?.claims.find((x) => x.id === ch.claims[0]);
                if (c) ctx.select({ kind: 'edge', id: pairKey(c.a, c.b) });
              } }, `Sources (${ch.claims.length})`),
            ),
          );
        } else {
          root.append(h('ol', { class: 'story-toc' }, ...chs.map((c, i) => h('li', null, h('button', { type: 'button', onclick: () => go(i) }, h('span', { class: 'tiny' }, years(c)), ' ', c.title)))));
        }
        root.append(
          h(
            'div',
            { class: 'story-nav' },
            h('button', { type: 'button', class: 'btn small', disabled: index < 0, onclick: () => go(index - 1), 'aria-label': 'Chapitre précédent' }, '‹ Précédent'),
            h('div', { class: 'story-dots', 'aria-hidden': 'true' }, ...chs.map((_, i) => h('span', { class: i === index ? 'on' : i < index ? 'done' : '' }))),
            index < chs.length - 1
              ? h('button', { type: 'button', class: 'btn primary small', onclick: () => go(index + 1), 'aria-label': 'Chapitre suivant' }, index < 0 ? 'Commencer ›' : 'Suivant ›')
              : h('button', { type: 'button', class: 'btn small', onclick: () => go(-1) }, 'Sommaire'),
          ),
        );
        if (stale || error) {
          root.append(
            h('p', { class: 'tiny' }, stale ? 'De nouveaux liens ont été trouvés depuis ce récit. ' : '', h('button', { type: 'button', class: 'linklike', disabled: busy, onclick: () => void write() }, busy ? 'Écriture…' : 'Réécrire le récit')),
          );
        }
      }
      if (error) root.append(h('p', { class: 'tiny warn', role: 'alert' }, error));
    }

    const onKey = (e: KeyboardEvent) => {
      if (!root || root.hidden || index < 0 || !story) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, dialog')) return;
      if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === 'Escape') go(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);

    return {
      overlay: {
        render(el: HTMLElement, why: Set<Why>) {
          root = el;
          const id = app.run?.id ?? null;
          // Une relecture rejoue une recherche finie : son récit existe déjà.
          const done = app.run?.status !== 'en_cours' || app.mode === 'replay';
          if (id !== runId || (why.has('run') && done && !story && !busy)) {
            if (id !== runId) {
              if (index >= 0) reset();
              story = null;
              stale = false;
              index = -1;
            }
            runId = id;
            if (id && done) return void load(id);
          }
          if (why.has('run') || why.has('addons') || why.has('server')) draw();
        },
      },
      deactivate() {
        window.removeEventListener('keydown', onKey);
        if (index >= 0) reset();
      },
    };
  },
};
