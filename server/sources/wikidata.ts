import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config';
import { normName, toCountryCode } from '../pipeline/entities';
import type { ActorInfo, ActorType } from '../../shared/types';
import { validLang } from './wikipedia';
import { wmJson } from './wikimedia';
import { currentLang } from '../i18n';

// Fiche d'un acteur : Wikidata dit qui il est et où est son siège, Wikipédia le résume.
// Wikipédia n'est pas une source officielle : la fiche décrit l'acteur, elle ne prouve aucun lien.

export interface Candidate {
  id: string;
  label: string;
  description: string;
  matchText: string;
}

// Mots qui, dans la description Wikidata, disent le genre d'acteur.
const TYPE_WORDS: Record<ActorType, RegExp> = {
  entreprise: /entreprise|soci[ée]t[ée]|compagnie|multinationale|conglom[ée]rat|fabricant|constructeur|fondeur|fonderie|producteur|fournisseur|[ée]quipementier|groupe|filiale|\bfirme?\b|company|corporation|manufacturer|conglomerate|subsidiary|business|maker|producer|supplier|foundry/i,
  organisation: /organisation|organization|association|alliance|consortium|fondation|foundation|\bong\b|\bngo\b|syndicat|\bunion\b|f[ée]d[ée]ration|federation|\bbloc\b|\bpacte?\b|institut|research/i,
  institution: /institution|agence|agency|minist[èe]re|ministry|banque centrale|central bank|tribunal|\bcourt\b|\bcour\b|commission|parlement|parliament|\bconseil\b|council|\boffice\b|d[ée]partement|department|autorit[ée]|authority|universit[ée]|university|arm[ée]e|\barmy\b|\bforces\b/i,
  personne: /homme|femme|personnalit[ée]|politicien|politique|entrepreneur|businessperson|politician|chef d.[ée]tat|pr[ée]sident|ministre|minister|\b(1[89]|20)\d\d\b/i,
  etat: /pays|[ée]tat|country|state|nation/i,
};
const NEVER = /homonymie|disambiguation|wikimedia|cat[ée]gorie|category|liste de|list of|mod[eè]le|template|family name|nom de famille/i;
// Une marque, un produit, une usine ou un lieu porte le nom de l'acteur sans être lui : la description commence alors par ce mot.
const NOT_ACTOR = /^((corporate )?brand|marque|produit|product|proc[ée]d[ée]|process|usine|factory|fab\b|smartphone|logiciel|software|syst[èe]me d.exploitation|operating system|famille|family|s[ée]rie|series|gamme|ville|capitale|city|village|commune|localit[ée]|locality|rivi[èe]re|river|[îi]le|island|hillfort|quartier)\b/i;
// Une filiale porte souvent le même sigle que sa maison mère.
const BRANCH = /filiale|subsidiary|succursale|branch/i;

// Les petits modèles confondent entreprise, organisation et institution : on les cherche ensemble,
// et la description Wikidata dit ensuite lequel c'est.
const ORG: ActorType[] = ['entreprise', 'organisation', 'institution'];

export function kindOf(type: ActorType, description: string): ActorType | null {
  const kinds = ORG.includes(type) ? ORG : [type];
  return kinds.find((k) => TYPE_WORDS[k].test(description)) ?? null;
}

// Un sigle court (« HMI », « CCS ») désigne bien des choses : il faut un premier résultat qui porte ce sigle comme nom, ou un mot du sujet.
const isAcronym = (q: string) => q.replace(/[^\p{L}\p{N}]/gu, '').length <= 4;

// Choisit l'entité qui correspond au nom et au genre d'acteur, ou rien : mieux vaut aucune fiche qu'une fausse.
// Points : nom exact 3 (début du nom 1), bon genre d'acteur 2, premier résultat 1, sujet de la recherche 1, filiale -2.
// weak : un sigle accepté sans mot du sujet, à confirmer par le pays.
export function pickCandidate(type: ActorType, query: string, list: Candidate[], context: string[]): { c: Candidate; kind: ActorType; weak: boolean } | null {
  const q = normName(query);
  const ctx = context.map((k) => k.toLowerCase()).filter((k) => k.length >= 4);
  let best: { c: Candidate; kind: ActorType; score: number; weak: boolean } | null = null;
  for (const [rank, c] of list.entries()) {
    const kind = NEVER.test(c.description) ? null : kindOf(type, c.description);
    if (!kind) continue;
    if (NOT_ACTOR.test(c.description)) continue;
    const m = normName(c.matchText);
    const l = normName(c.label);
    let score = m === q || l === q ? 3 : m.startsWith(q) || l.startsWith(q) ? 1 : 0;
    if (score === 0) continue;
    const inContext = ctx.some((k) => c.description.toLowerCase().includes(k));
    if (isAcronym(query) && !inContext && !(rank === 0 && l === q)) continue;
    score += 2;
    if (rank === 0) score += 1;
    if (inContext) score += 1;
    if (BRANCH.test(c.description) && !BRANCH.test(query)) score -= 2;
    if (!best || score > best.score) best = { c, kind, score, weak: isAcronym(query) && !inContext };
  }
  return best && best.score >= 3 ? { c: best.c, kind: best.kind, weak: best.weak } : null;
}

// ---------- Cache sur disque (30 jours) ----------

const TTL = 30 * 24 * 3600 * 1000;
const FILE = path.join(HOME, 'cache', 'acteurs.json');
type Entry = { at: number; info: ActorInfo | null };
let cache: Record<string, Entry> | null = null;

function load(): Record<string, Entry> {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Record<string, Entry>;
  } catch {
    cache = {};
  }
  return cache;
}

function save(): void {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(FILE, JSON.stringify(cache), { mode: 0o600 });
  } catch (err) {
    console.error('Cache des acteurs non écrit :', err);
  }
}

// ---------- Appels Wikidata ----------

const WD = 'https://www.wikidata.org/w/api.php';

function wdUrl(params: Record<string, string>): URL {
  const u = new URL(WD);
  for (const [k, v] of Object.entries({ ...params, format: 'json' })) u.searchParams.set(k, v);
  return u;
}

async function search(q: string, signal?: AbortSignal): Promise<Candidate[]> {
  const j = (await wmJson(wdUrl({ action: 'wbsearchentities', search: q.slice(0, 120), language: 'en', uselang: currentLang(), type: 'item', limit: '7' }), signal)) as {
    search?: { id: string; label?: string; description?: string; match?: { text?: string } }[];
  };
  return (j.search ?? []).map((x) => ({ id: x.id, label: x.label ?? '', description: x.description ?? '', matchText: x.match?.text ?? x.label ?? '' }));
}

type Claims = Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
interface Entity {
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  claims?: Claims;
  sitelinks?: Record<string, { title: string }>;
}

async function entity(id: string, props: string, signal?: AbortSignal): Promise<Entity | null> {
  if (!/^Q\d+$/.test(id)) return null;
  const j = (await wmJson(wdUrl({ action: 'wbgetentities', ids: id, props, languages: 'fr|en', sitefilter: 'frwiki|enwiki' }), signal)) as { entities?: Record<string, Entity> };
  return j.entities?.[id] ?? null;
}

function firstValue(claims: Claims | undefined, prop: string): unknown {
  return claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
}

const isoOfQid = new Map<string, string | null>();
async function countryIso(qid: string, signal?: AbortSignal): Promise<string | null> {
  if (isoOfQid.has(qid)) return isoOfQid.get(qid)!;
  const e = await entity(qid, 'claims', signal);
  const iso = firstValue(e?.claims, 'P297');
  const code = typeof iso === 'string' && /^[A-Z]{2}$/.test(iso) ? iso : null;
  isoOfQid.set(qid, code);
  return code;
}

async function extract(lang: string, title: string, signal?: AbortSignal): Promise<string | null> {
  const l = validLang(lang);
  if (!l) return null;
  const u = new URL(`https://${l}.wikipedia.org/w/api.php`);
  for (const [k, v] of Object.entries({ action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', exchars: '700', redirects: '1', titles: title, format: 'json', formatversion: '2' })) u.searchParams.set(k, v);
  const j = (await wmJson(u, signal)) as { query?: { pages?: { extract?: string }[] } };
  const t = j.query?.pages?.[0]?.extract?.trim();
  return t ? t : null;
}

function coords(v: unknown): { lat: number; lon: number } | null {
  const c = v as { latitude?: unknown; longitude?: unknown } | undefined;
  const lat = Number(c?.latitude);
  const lon = Number(c?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// Lieu du siège : la ville de P159 et ses coordonnées, sinon les coordonnées de l'acteur lui-même.
// Libellé dans la langue de l'interface, sinon dans l'autre.
function pick(m: Record<string, { value: string }> | undefined): string | null {
  const [a, b] = currentLang() === 'en' ? ['en', 'fr'] : ['fr', 'en'];
  return m?.[a]?.value ?? m?.[b]?.value ?? null;
}

const placeOfQid = new Map<string, ActorInfo['place']>();
async function placeOf(e: Entity, signal?: AbortSignal): Promise<ActorInfo['place']> {
  const hq = firstValue(e.claims, 'P159') as { id?: string } | undefined;
  if (hq?.id && /^Q\d+$/.test(hq.id)) {
    const pk = `${currentLang()}:${hq.id}`;
    if (!placeOfQid.has(pk)) {
      const city = await entity(hq.id, 'labels|claims', signal);
      const c = coords(firstValue(city?.claims, 'P625'));
      placeOfQid.set(pk, c ? { name: pick(city?.labels) ?? '', ...c } : null);
    }
    const p = placeOfQid.get(pk);
    if (p) return p;
  }
  const own = coords(firstValue(e.claims, 'P625'));
  return own ? { name: '', ...own } : null;
}

export async function build(id: string, kind: ActorType, signal?: AbortSignal): Promise<ActorInfo | null> {
  const e = await entity(id, 'labels|descriptions|claims|sitelinks', signal);
  if (!e) return null;
  const country = firstValue(e.claims, 'P17') as { id?: string } | undefined;
  const inception = firstValue(e.claims, 'P571') as { time?: string } | undefined;
  const site = firstValue(e.claims, 'P856');
  const order = currentLang() === 'en' ? ['en', 'fr'] : ['fr', 'en'];
  const wl = order.find((l) => e.sitelinks?.[`${l}wiki`]);
  const link = wl ? { lang: wl, title: e.sitelinks![`${wl}wiki`].title } : null;
  return {
    qid: id,
    kind,
    label: pick(e.labels) ?? id,
    description: pick(e.descriptions),
    extract: link ? await extract(link.lang, link.title, signal).catch(() => null) : null,
    url: link ? `https://${link.lang}.wikipedia.org/wiki/${encodeURIComponent(link.title.replace(/ /g, '_'))}` : null,
    lang: link?.lang ?? null,
    country: country?.id ? await countryIso(country.id, signal) : null,
    place: await placeOf(e, signal).catch(() => null),
    founded: inception?.time ? (/^[+-]?(\d{1,4})-/.exec(inception.time)?.[1] ?? null) : null,
    website: typeof site === 'string' && /^https?:\/\//.test(site) ? site : null,
  };
}

const inflight = new Map<string, Promise<ActorInfo | null>>();

// Cherche la fiche d'un acteur par son nom puis par la forme lue dans la source.
export function lookupActor(raw: { name: string; mention: string; type: ActorType; country: string }, context: string[], signal?: AbortSignal): Promise<ActorInfo | null> {
  // Une fiche par langue : l'ancienne clé reste celle du français.
  const key = `${currentLang() === 'en' ? 'en:' : ''}${ORG.includes(raw.type) ? 'org' : raw.type}:${normName(raw.name)}`;
  const hit = load()[key];
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.info);
  const running = inflight.get(key);
  if (running) return running;
  const job = (async () => {
    // « Hermes Microvision, Inc. » se cherche aussi sans sa forme juridique.
    const forms = [raw.name, raw.mention].flatMap((x) => [x.replace(/[.,;:()]/g, ' ').replace(/\s+/g, ' ').trim(), normName(x)]);
    // Le nom long d'abord : il est moins ambigu qu'un sigle.
    const queries = [...new Map(forms.filter((x) => x.length >= 2).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => b.length - a.length);
    for (const q of queries) {
      const p = pickCandidate(raw.type, q, await search(q, signal), context);
      if (!p) continue;
      const info = await build(p.c.id, p.kind, signal);
      // « BIS » : Bureau of Industry and Security (US) ou Banque des règlements internationaux (CH) ? Le pays tranche.
      if (p.weak && info?.country !== toCountryCode(raw.country)) continue;
      return info;
    }
    return null;
  })();
  inflight.set(key, job);
  return job
    .then((info) => {
      load()[key] = { at: Date.now(), info };
      save();
      return info;
    })
    .finally(() => inflight.delete(key));
}
