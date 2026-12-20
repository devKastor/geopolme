// Refait les fiches Wikidata des acteurs d'une recherche enregistrée (la démo par défaut).
// Même règle que la recherche en direct : même entité Wikidata, même acteur ; pays du siège selon Wikidata.
// Usage : npx tsx scripts/enrich-demo.ts [fichier.json]
import fs from 'node:fs';
import { applyEvent, emptyRun } from '../shared/reduce';
import type { Actor, ActorInfo, RunState, TimedEvent } from '../shared/types';
import { lookupActor } from '../server/sources/wikidata';

const FILE = process.argv[2] ?? new URL('../demo/demo.json', import.meta.url);
const demo = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { state: RunState; events: TimedEvent[] };
const context = [...(demo.state.plan?.keywords ?? []), demo.state.plan?.focus?.name ?? ''];

const info = new Map<string, ActorInfo | null>();
for (const a of demo.state.actors) {
  if (a.type === 'etat') continue;
  const longest = [a.name, ...a.aliases].sort((x, y) => y.length - x.length)[0];
  info.set(a.id, await lookupActor({ name: a.name, mention: longest, type: a.modelType ?? a.type, country: a.modelCountry ?? a.country }, context));
  console.log(a.name, '→', info.get(a.id)?.label ?? 'aucune fiche');
}

// Le premier acteur apparu garde l'entité ; les suivants s'y fondent.
const owner = new Map<string, string>();
const into = new Map<string, string>();
for (const te of demo.events) {
  if (te.e.type !== 'actor') continue;
  const i = info.get(te.e.actor.id);
  if (!i) continue;
  const first = owner.get(i.qid);
  if (!first) owner.set(i.qid, te.e.actor.id);
  else if (first !== te.e.actor.id) into.set(te.e.actor.id, first);
}

const canon = (id: string) => into.get(id) ?? id;
const names = new Map<string, Actor>(demo.state.actors.map((a) => [a.id, a]));
const events: TimedEvent[] = [];
for (const te of demo.events) {
  const e = structuredClone(te.e);
  if (e.type === 'actor') {
    const target = into.get(e.actor.id);
    if (target) {
      // L'autre nom devient un alias de l'acteur gardé.
      const kept = structuredClone(names.get(target)!);
      const n = e.actor.name;
      if (!kept.aliases.includes(n)) kept.aliases.push(n);
      names.set(target, kept);
      continue;
    }
    // Une fiche déjà posée est retirée d'abord : on repart de ce que disait l'IA.
    if (e.actor.modelCountry) e.actor.country = e.actor.modelCountry;
    if (e.actor.modelType) e.actor.type = e.actor.modelType;
    delete e.actor.modelCountry;
    delete e.actor.modelType;
    delete e.actor.info;
    const i = info.get(e.actor.id);
    if (i !== undefined) {
      e.actor.info = i;
      if (i?.country && i.country !== e.actor.country) {
        e.actor.modelCountry = e.actor.country;
        e.actor.country = i.country;
      }
      if (i && i.kind !== e.actor.type && e.actor.type !== 'personne') {
        e.actor.modelType = e.actor.type;
        e.actor.type = i.kind;
      }
    }
  }
  if (e.type === 'claim') {
    e.claim.a = canon(e.claim.a);
    e.claim.b = canon(e.claim.b);
    if (e.claim.a === e.claim.b) continue;
  }
  events.push({ t: te.t, e });
}

// Les alias fusionnés arrivent avec le dernier état de l'acteur gardé.
for (const id of new Set(into.values())) {
  const last = events.findLast((te) => te.e.type === 'actor' && te.e.actor.id === id);
  if (last?.e.type === 'actor') last.e.actor.aliases = [...new Set([...last.e.actor.aliases, ...names.get(id)!.aliases])];
}

const { id, question, categories, createdAt, status, plan, message, demo: note } = demo.state;
const state = emptyRun({ id, question, categories, createdAt, status, plan, message, demo: note });
for (const te of events) applyEvent(state, te.e, te.t);
fs.writeFileSync(FILE, JSON.stringify({ state, events }));
console.log(`Démo : ${state.actors.length} acteurs (${into.size} fusionné(s)), ${state.claims.length} liens.`);
