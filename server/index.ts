import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViteDevServer } from 'vite';
import { z } from 'zod';
import { ACTOR_TYPE_IDS, CATEGORY_IDS, PROVIDER_IDS } from '../shared/catalog';
import type { ProviderId, TimedEvent } from '../shared/types';
import { loadConfig, refLabel, scrub, TeamSchema, updateConfig } from './config';
import { rangeOf, series, tickersOf } from './addons/bourse';
import { savedStory, storyHash, writeStory } from './addons/recit';
import { readLedger, record } from './ledger';
import { L, currentLang, langCtx, langOf } from './i18n';
import { HttpError, hostAllowed, originAllowed, readJson, send } from './http';
import { listModels, LlmError, providerReady } from './llm';
import { KNOWN_PRICES, PROVIDERS } from './llm/providers';
import { estimate, priceOf, resolveTeam } from './pipeline/estimate';
import { makePlan } from './pipeline/plan';
import { activeJob, getJob, RunJob } from './pipeline/run';
import { hostOf } from './sources/levels';
import { addReport, deleteRun, demoRun, listRuns, loadRun } from './store';

const PORT = Number(process.env.PORT ?? 5199);
// 127.0.0.1 par défaut : jamais joignable depuis le réseau. Dans Docker seulement, 0.0.0.0 (le port publié reste limité à 127.0.0.1).
const BIND = process.env.GEOPOLME_BIND || '127.0.0.1';
const PROD = process.env.NODE_ENV === 'production';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

// ---------- Modèles disponibles par fournisseur ----------

const modelCache = new Map<ProviderId, { models: string[]; error: string | null }>();

async function refreshModels(id: ProviderId): Promise<void> {
  try {
    modelCache.set(id, { models: await listModels(id), error: null });
  } catch (err) {
    modelCache.set(id, { models: [], error: scrub(err instanceof Error ? err.message : String(err)) });
  }
}

function publicState() {
  const cfg = loadConfig();
  return {
    providers: PROVIDER_IDS.map((id) => {
      const def = PROVIDERS[id];
      const p = cfg.providers[id] ?? {};
      const cache = modelCache.get(id);
      return {
        id,
        label: def.label,
        needsKey: def.needsKey,
        editableUrl: !!def.editableUrl,
        keyHelp: def.keyHelp ?? null,
        hasKey: !!p.key,
        keyHint: p.key ? `••••${p.key.slice(-4)}` : null,
        localAuth: !!p.localAuth,
        baseUrl: p.baseUrl ?? def.baseUrl,
        ready: providerReady(id) && !!cache?.models.length,
        models: cache?.models ?? [],
        error: cache?.error ?? null,
      };
    }),
    team: cfg.team,
    prices: cfg.prices,
    knownPrices: KNOWN_PRICES,
    budgetTokens: cfg.budgetTokens,
    blockedDomains: cfg.blockedDomains,
    runs: listRuns(),
    activeRunId: activeJob()?.id ?? null,
    hasDemo: fs.existsSync(path.join(ROOT, 'demo', 'demo.json')),
  };
}

// ---------- Validation des entrées ----------

const urlString = z.string().max(300).refine((u) => /^https?:\/\/[^\s]+$/.test(u), 'http(s) URL expected');
const ProviderBody = z.object({ key: z.string().max(500).optional(), baseUrl: urlString.optional(), localAuth: z.boolean().optional() });
const Price = z.object({ in: z.number().min(0).max(1000), out: z.number().min(0).max(1000) });
const SettingsBody = z.object({ team: TeamSchema, prices: z.record(z.string().max(260), Price), budgetTokens: z.number().int().min(10_000).max(20_000_000) });
const Question = z.string().trim().min(3).max(400);
const Categories = z.array(z.enum(CATEGORY_IDS)).max(CATEGORY_IDS.length);
const PlanBody = z.object({ question: Question, categories: Categories });
const PlanSchema = z.object({
  interpretation: z.string().max(500),
  focus: z.object({ name: z.string().min(1).max(120), type: z.enum(ACTOR_TYPE_IDS), country: z.string().regex(/^[A-Z]{2}$/) }).nullable(),
  suggestedAgents: z.number().int().min(1).max(5),
  rationale: z.string().max(300),
  angles: z.array(
    z.object({
      title: z.string().min(1).max(90),
      goal: z.string().max(300),
      queries: z.array(z.string().max(80)).max(3),
      wikipedia: z.array(z.object({ lang: z.string().regex(/^[a-z]{2,3}(-[a-z]{2,8})?$/), title: z.string().min(1).max(200) })).max(3),
    }),
  ).min(1).max(5),
  marketQueries: z.array(z.string().max(60)).max(3),
  keywords: z.array(z.string().max(60)).max(17),
  privatePerson: z.boolean(),
  model: z.string().max(260),
});
const RunBody = z.object({ question: Question, categories: Categories, plan: PlanSchema, agentCount: z.number().int().min(1).max(5) });
const ReportBody = z.object({ runId: z.string().max(64), claimId: z.string().max(32), reason: z.string().trim().min(3).max(500) });
const DomainBody = z.object({ domain: z.string().min(3).max(253) });

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, `${L('Entrée invalide', 'Invalid input')} : ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(' ; ')}`);
  return r.data;
}

function providerId(raw: string): ProviderId {
  if (!(PROVIDER_IDS as readonly string[]).includes(raw)) throw new HttpError(404, L('Fournisseur inconnu', 'Unknown provider'));
  return raw as ProviderId;
}

// ---------- Routes ----------

function streamEvents(req: http.IncomingMessage, res: http.ServerResponse, job: RunJob): void {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
  const write = (te: TimedEvent) => res.write(`data: ${JSON.stringify(te)}\n\n`);
  for (const te of job.events) write(te);
  if (job.state.status !== 'en_cours') {
    res.end();
    return;
  }
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  const off = job.on((te) => {
    write(te);
    if (te.e.type === 'done') {
      clearInterval(ping);
      off();
      res.end();
    }
  });
  req.on('close', () => {
    clearInterval(ping);
    off();
  });
}

async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const m = req.method ?? 'GET';
  const p = url.pathname;
  let r: RegExpMatchArray | null;

  if (m === 'GET' && p === '/api/state') return send(res, 200, publicState());

  if ((r = p.match(/^\/api\/providers\/([a-z]+)$/))) {
    const id = providerId(r[1]);
    if (m === 'POST') {
      const body = parse(ProviderBody, await readJson(req));
      updateConfig((c) => {
        const cur = c.providers[id] ?? {};
        if (body.key !== undefined) cur.key = body.key.trim() || undefined;
        if (body.baseUrl !== undefined && PROVIDERS[id].editableUrl) cur.baseUrl = body.baseUrl.trim();
        if (body.localAuth !== undefined && id === 'anthropic') cur.localAuth = body.localAuth;
        c.providers[id] = cur;
      });
      await refreshModels(id);
      return send(res, 200, publicState());
    }
    if (m === 'DELETE') {
      updateConfig((c) => {
        delete c.providers[id];
      });
      modelCache.delete(id);
      return send(res, 200, publicState());
    }
  }

  if ((r = p.match(/^\/api\/providers\/([a-z]+)\/test$/)) && m === 'POST') {
    await refreshModels(providerId(r[1]));
    return send(res, 200, publicState());
  }

  if (p === '/api/settings' && m === 'PUT') {
    const body = parse(SettingsBody, await readJson(req));
    updateConfig((c) => {
      c.team = body.team;
      c.prices = body.prices;
      c.budgetTokens = body.budgetTokens;
    });
    return send(res, 200, publicState());
  }

  if (p === '/api/plan' && m === 'POST') {
    const body = parse(PlanBody, await readJson(req));
    const cfg = loadConfig();
    if (!cfg.team.chef) throw new HttpError(409, L('Choisissez d’abord le modèle du chef dans les réglages.', 'Pick the lead’s model in Settings first.'));
    const { plan, usage } = await makePlan(body.question, body.categories, cfg.team.chef);
    const price = priceOf(cfg, cfg.team.chef);
    record(refLabel(cfg.team.chef), usage.input, usage.output, price ? (usage.input * price.in + usage.output * price.out) / 1e6 : null);
    return send(res, 200, { plan, usage, estimates: [1, 2, 3, 4, 5].map((n) => estimate(cfg, n)) });
  }

  if (p === '/api/runs' && m === 'POST') {
    const body = parse(RunBody, await readJson(req));
    if (body.plan.privatePerson) throw new HttpError(422, L('GeopolMe ne trace pas les liens des personnes privées.', 'GeopolMe does not map private persons.'));
    if (activeJob()) throw new HttpError(409, L('Une recherche est déjà en cours.', 'A search is already running.'));
    const job = new RunJob(body.question, body.categories, body.plan, resolveTeam(loadConfig(), body.agentCount));
    void job.start();
    return send(res, 200, { id: job.id });
  }

  if (p === '/api/runs' && m === 'GET') return send(res, 200, listRuns());

  if (p === '/api/consommation' && m === 'GET') return send(res, 200, readLedger());

  // Modules : chaque module n'a accès qu'à ses propres routes.
  if (p === '/api/modules/bourse/titres' && m === 'GET') return send(res, 200, await tickersOf((url.searchParams.get('qids') ?? '').split('|').filter(Boolean)));
  if (p === '/api/modules/bourse/cours' && m === 'GET') return send(res, 200, await series(url.searchParams.get('symbole') ?? '', rangeOf(url.searchParams.get('periode'))));

  // Récit : GET lit le récit gardé (null s'il n'y en a pas), POST l'écrit avec le modèle du chef (payant).
  if ((r = p.match(/^\/api\/modules\/recit\/([a-z0-9-]+)$/))) {
    const demo = demoRun();
    const file = loadRun(r[1]) ?? (demo?.state.id === r[1] ? demo : null);
    if (!file) throw new HttpError(404, L('Recherche introuvable', 'Search not found'));
    if (m === 'GET') {
      const story = savedStory(file.state.id);
      return send(res, 200, { story, stale: !!story && story.hash !== storyHash(file.state) });
    }
    if (m === 'POST') {
      const cfg = loadConfig();
      if (!cfg.team.chef) throw new HttpError(409, L('Choisissez d’abord le modèle du chef dans les réglages.', 'Pick the lead’s model in Settings first.'));
      const label = refLabel(cfg.team.chef);
      const { story, usage } = await writeStory(file.state, cfg.team.chef, label);
      const price = priceOf(cfg, cfg.team.chef);
      record(label, usage.input, usage.output, price ? (usage.input * price.in + usage.output * price.out) / 1e6 : null);
      return send(res, 200, { story, stale: false, usage });
    }
  }

  if ((r = p.match(/^\/api\/runs\/([a-z0-9-]+)\/events$/)) && m === 'GET') {
    const job = getJob(r[1]);
    if (!job) throw new HttpError(404, L('Recherche introuvable', 'Search not found'));
    return streamEvents(req, res, job);
  }

  if ((r = p.match(/^\/api\/runs\/([a-z0-9-]+)\/stop$/)) && m === 'POST') {
    getJob(r[1])?.stop();
    return send(res, 200, { ok: true });
  }

  if ((r = p.match(/^\/api\/runs\/([a-z0-9-]+)$/))) {
    if (m === 'GET') {
      const job = getJob(r[1]);
      const file = job ? { state: job.state, events: job.events } : loadRun(r[1]);
      if (!file) throw new HttpError(404, L('Recherche introuvable', 'Search not found'));
      return send(res, 200, file);
    }
    if (m === 'DELETE') return send(res, 200, { ok: deleteRun(r[1]) });
  }

  if (p === '/api/demo' && m === 'GET') {
    const demo = demoRun(currentLang());
    if (!demo) throw new HttpError(404, L('Pas de démonstration', 'No demo'));
    return send(res, 200, demo);
  }

  if (p === '/api/signalements' && m === 'POST') {
    addReport(parse(ReportBody, await readJson(req)));
    return send(res, 200, { ok: true });
  }

  if (p === '/api/blocklist' && (m === 'POST' || m === 'DELETE')) {
    const host = hostOf(`https://${parse(DomainBody, await readJson(req)).domain.replace(/^https?:\/\//, '')}`);
    if (!host) throw new HttpError(400, L('Site invalide', 'Invalid site'));
    updateConfig((c) => {
      c.blockedDomains = c.blockedDomains.filter((d) => d !== host);
      if (m === 'POST') c.blockedDomains.push(host);
    });
    return send(res, 200, publicState());
  }

  throw new HttpError(404, L('Route inconnue', 'Unknown route'));
}

// ---------- Fichiers de l'interface ----------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function serveStatic(url: URL, res: http.ServerResponse): void {
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

let vite: ViteDevServer | null = null;

const server = http.createServer((req, res) => {
  if (!hostAllowed(req.headers.host, PORT)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Host refused');
    return;
  }
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    if (!originAllowed(req, PORT)) {
      send(res, 403, { error: 'Origin refused' });
      return;
    }
    const lang = langOf(req.headers['x-geopolme-lang'] ?? url.searchParams.get('lang') ?? undefined);
    langCtx.run(lang, () => api(req, res, url)).catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : err instanceof LlmError ? 502 : 500;
      const message = scrub(err instanceof Error ? err.message : String(err));
      if (status === 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: message });
      else res.end();
    });
    return;
  }
  if (PROD) return serveStatic(url, res);
  if (!vite) {
    res.writeHead(503).end('…');
    return;
  }
  vite.middlewares(req, res);
});

server.listen(PORT, BIND, async () => {
  if (!PROD) {
    const { createServer } = await import('vite');
    vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
  }
  console.log(`GeopolMe : http://127.0.0.1:${PORT}`);
  for (const id of PROVIDER_IDS) if (providerReady(id) && (id !== 'compatible' || loadConfig().providers.compatible?.baseUrl)) void refreshModels(id);
});
