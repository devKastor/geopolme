import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViteDevServer } from 'vite';
import { PROVIDER_IDS } from '../shared/catalog';
import type { TimedEvent } from '../shared/types';
import { loadConfig, scrub } from './config';
import { L, langOf, withLang } from './i18n';
import { HttpError, hostAllowed, originAllowed, readJson, send } from './http';
import { LlmError, providerReady } from './llm';
import { getJob, type RunJob } from './pipeline/run';
import { refreshModels, route } from './router';

const PORT = Number(process.env.PORT ?? 5199);
// 127.0.0.1 par défaut : jamais joignable depuis le réseau. Dans Docker seulement, 0.0.0.0 (le port publié reste limité à 127.0.0.1).
const BIND = process.env.GEOPOLME_BIND || '127.0.0.1';
const PROD = process.env.NODE_ENV === 'production';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

// ---------- Suivi en direct (flux d'événements) ----------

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
    const events = url.pathname.match(/^\/api\/runs\/([a-z0-9-]+)\/events$/);
    const handle = async () => {
      if (events && req.method === 'GET') {
        const job = getJob(events[1]);
        if (!job) throw new HttpError(404, L('Recherche introuvable', 'Search not found'));
        return streamEvents(req, res, job);
      }
      const body = await route({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body: () => readJson(req) });
      send(res, 200, body);
    };
    withLang(lang, handle).catch((err: unknown) => {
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
