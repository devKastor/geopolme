import type { Category } from '../shared/catalog';
import { lang, t } from './i18n';
import type { Estimate, Ledger, ModelRef, Plan, ProviderId, RunFile, RunSummary, TimedEvent } from '../shared/types';

export interface ProviderState {
  id: ProviderId;
  label: string;
  needsKey: boolean;
  editableUrl: boolean;
  keyHelp: string | null;
  hasKey: boolean;
  keyHint: string | null;
  localAuth: boolean;
  baseUrl: string;
  ready: boolean;
  models: string[];
  error: string | null;
}

export interface Team {
  chef: ModelRef | null;
  chercheurs: ModelRef[];
  verificateur: ModelRef | null;
  contradicteur: ModelRef | null;
}

export interface ServerState {
  providers: ProviderState[];
  team: Team;
  prices: Record<string, { in: number; out: number }>;
  knownPrices: Record<string, { in: number; out: number }>;
  budgetTokens: number;
  blockedDomains: string[];
  runs: RunSummary[];
  activeRunId: string | null;
  hasDemo: boolean;
}

export interface PlanResponse {
  plan: Plan;
  usage: { input: number; output: number };
  estimates: Estimate[];
}

// Version de démonstration publique (npm run build:demo) : aucune IA, aucun serveur, la démo se rejoue seule.
export const STATIC = import.meta.env.VITE_GEOPOLME_STATIC === '1';
export const STATIC_MESSAGE = t('static');
let demoFile: Promise<RunFile> | null = null;
const loadDemo = () => (demoFile ??= fetch(new URL(lang === 'en' ? 'demo.en.json' : 'demo.json', document.baseURI)).then((r) => r.json() as Promise<RunFile>));

async function staticCall<T>(method: string, path: string): Promise<T> {
  const demo = await loadDemo();
  if (method === 'GET' && path === '/api/state') {
    const s = demo.state;
    const runs: RunSummary[] = [{ id: s.id, question: s.question, createdAt: s.createdAt, status: s.status, confirmed: s.claims.filter((c) => c.status === 'confirmee').length, demo: true }];
    return { providers: [], team: { chef: null, chercheurs: [], verificateur: null, contradicteur: null }, prices: {}, knownPrices: {}, budgetTokens: 0, blockedDomains: [], runs, activeRunId: null, hasDemo: true } as T;
  }
  if (method === 'GET' && (path.startsWith('/api/demo') || path === `/api/runs/${demo.state.id}`)) return demo as T;
  if (method === 'GET' && path === '/api/consommation') return {} as T;
  throw new Error(STATIC_MESSAGE);
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (STATIC) return staticCall<T>(method, path);
  const res = await fetch(path, {
    method,
    headers: { 'x-geopolme-lang': lang, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Erreur ${res.status}`);
  return json as T;
}

export const api = {
  state: () => call<ServerState>('GET', '/api/state'),
  saveProvider: (id: ProviderId, body: { key?: string; baseUrl?: string; localAuth?: boolean }) => call<ServerState>('POST', `/api/providers/${id}`, body),
  removeProvider: (id: ProviderId) => call<ServerState>('DELETE', `/api/providers/${id}`),
  testProvider: (id: ProviderId) => call<ServerState>('POST', `/api/providers/${id}/test`, {}),
  saveSettings: (body: { team: Team; prices: ServerState['prices']; budgetTokens: number }) => call<ServerState>('PUT', '/api/settings', body),
  plan: (question: string, categories: Category[], signal?: AbortSignal) => call<PlanResponse>('POST', '/api/plan', { question, categories }, signal),
  startRun: (body: { question: string; categories: Category[]; plan: Plan; agentCount: number }) => call<{ id: string }>('POST', '/api/runs', body),
  stopRun: (id: string) => call<{ ok: boolean }>('POST', `/api/runs/${id}/stop`, {}),
  run: (id: string) => call<RunFile>('GET', `/api/runs/${id}`),
  deleteRun: (id: string) => call<{ ok: boolean }>('DELETE', `/api/runs/${id}`),
  demo: () => call<RunFile>('GET', `/api/demo?lang=${lang}`),
  usage: () => call<Ledger>('GET', '/api/consommation'),
  report: (runId: string, claimId: string, reason: string) => call<{ ok: boolean }>('POST', '/api/signalements', { runId, claimId, reason }),
  block: (domain: string) => call<ServerState>('POST', '/api/blocklist', { domain }),
  unblock: (domain: string) => call<ServerState>('DELETE', '/api/blocklist', { domain }),
};

// Suit une recherche en direct. Au rebranchement, le serveur renvoie tout depuis le début :
// on saute ce qui a déjà été appliqué.
export function follow(id: string, onEvent: (te: TimedEvent) => void, onEnd: () => void): () => void {
  let applied = 0;
  let seen = 0;
  const es = new EventSource(`/api/runs/${id}/events`);
  es.onopen = () => {
    seen = 0;
  };
  es.onmessage = (msg) => {
    seen++;
    if (seen <= applied) return;
    applied = seen;
    const te = JSON.parse(msg.data) as TimedEvent;
    onEvent(te);
    if (te.e.type === 'done') {
      es.close();
      onEnd();
    }
  };
  return () => es.close();
}
