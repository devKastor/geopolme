import type { RunEvent, RunMeta, RunState } from './types';

export function emptyRun(meta: RunMeta): RunState {
  return { ...meta, agents: [], actors: [], sources: [], claims: [], markets: [], usage: { input: 0, output: 0, costUsd: null }, logs: [] };
}

function upsert<T extends { id: string }>(list: T[], item: T): void {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) list.push(item);
  else list[i] = item;
}

// Applique un événement de recherche à l'état (même code côté serveur et côté carte).
export function applyEvent(s: RunState, e: RunEvent, t = 0): void {
  switch (e.type) {
    case 'run':
      Object.assign(s, e.run);
      break;
    case 'agent':
      upsert(s.agents, e.agent);
      break;
    case 'actor':
      upsert(s.actors, e.actor);
      break;
    case 'source':
      upsert(s.sources, e.source);
      break;
    case 'claim':
      upsert(s.claims, e.claim);
      break;
    case 'markets':
      s.markets = e.markets;
      break;
    case 'usage':
      s.usage = e.usage;
      break;
    case 'log':
      s.logs.push({ t, message: e.message, warn: e.warn });
      if (s.logs.length > 300) s.logs.shift();
      break;
    case 'done':
      s.status = e.status;
      s.message = e.message;
      break;
  }
}
