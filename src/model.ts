import { ACTOR_TYPE_IDS, LEVEL_IDS, LEVEL_RANK, RELATIONS, type ActorType, type Level } from '../shared/catalog';
import { independentQuotes } from '../shared/text';
import type { Claim, RunState, Source } from '../shared/types';

export interface Filters {
  levels: Set<Level>;
  types: Set<ActorType>;
  years: [number, number] | null;
}

export function defaultFilters(): Filters {
  return { levels: new Set(LEVEL_IDS), types: new Set(ACTOR_TYPE_IDS), years: null };
}

export type EdgeLevel = Level | 'pending';

export interface EdgeModel {
  key: string;
  a: string;
  b: string;
  claims: Claim[];
  level: EdgeLevel;
  direction: 'ab' | 'ba' | null;
  contested: boolean;
  independent: number;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function claimYear(c: Claim, sources: Map<string, Source>): number | null {
  const raw = c.eventDate ?? sources.get(c.sourceId)?.date ?? null;
  const y = raw ? Number(raw.slice(0, 4)) : NaN;
  return Number.isFinite(y) ? y : null;
}

// Les liens visibles, regroupés par paire d'acteurs.
export function buildEdges(run: RunState, f: Filters, showPending: boolean, hiddenDomains: Set<string> = new Set()): Map<string, EdgeModel> {
  const actors = new Map(run.actors.map((a) => [a.id, a]));
  const sources = new Map(run.sources.map((s) => [s.id, s]));
  const groups = new Map<string, Claim[]>();
  for (const c of run.claims) {
    if (c.status === 'rejetee') continue;
    if (c.status === 'proposee' && !showPending) continue;
    if (c.status !== 'proposee' && !f.levels.has(c.level)) continue;
    if (hiddenDomains.size && hiddenDomains.has(sources.get(c.sourceId)?.domain ?? '')) continue;
    const A = actors.get(c.a);
    const B = actors.get(c.b);
    if (!A || !B || !f.types.has(A.type) || !f.types.has(B.type)) continue;
    if (f.years) {
      const y = claimYear(c, sources);
      if (y !== null && (y < f.years[0] || y > f.years[1])) continue;
    }
    const k = pairKey(c.a, c.b);
    const list = groups.get(k);
    if (list) list.push(c);
    else groups.set(k, [c]);
  }
  const out = new Map<string, EdgeModel>();
  for (const [key, claims] of groups) {
    const [a, b] = key.split('|');
    const settled = claims.filter((c) => c.status !== 'proposee');
    let level: EdgeLevel = 'pending';
    for (const c of settled) if (level === 'pending' || LEVEL_RANK[c.level] < LEVEL_RANK[level]) level = c.level;
    let ab = 0;
    let ba = 0;
    for (const c of settled) {
      if (!RELATIONS[c.relation].directed || c.status !== 'confirmee') continue;
      if (c.a === a) ab++;
      else ba++;
    }
    out.set(key, {
      key,
      a,
      b,
      claims,
      level,
      direction: ab > ba ? 'ab' : ba > ab ? 'ba' : null,
      contested: settled.some((c) => c.contradictions.length > 0),
      independent: independentQuotes(settled.map((c) => c.quote)),
    });
  }
  return out;
}

export function countByStatus(run: RunState): Record<Claim['status'], number> {
  const out = { proposee: 0, confirmee: 0, mention: 0, rejetee: 0 };
  for (const c of run.claims) out[c.status]++;
  return out;
}
