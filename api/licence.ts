// Vérifie une licence pour l'écran d'activation de la version web (même contrôle que le relais).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { licenceOk } from './relais.js';

// shortcut: limite par instance ; kastor.ca reste l'arbitre de la validité.
const tries = new Map<string, { n: number; since: number }>();

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<{ email?: unknown; key?: unknown }> {
  let raw = '';
  for await (const c of req) {
    raw += c;
    if (raw.length > 2000) throw new Error('trop long');
  }
  return JSON.parse(raw || '{}') as { email?: unknown; key?: unknown };
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST seulement' });
  const site = String(req.headers['sec-fetch-site'] ?? '');
  if (site && site !== 'same-origin') return json(res, 403, { error: 'Origine refusée' });
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  const now = Date.now();
  const tr = tries.get(ip);
  if (!tr || now - tr.since > 10 * 60_000) tries.set(ip, { n: 1, since: now });
  else if (++tr.n > 20) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard.' });
  let body: { email?: unknown; key?: unknown };
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, { error: 'Demande invalide' });
  }
  if (typeof body.email !== 'string' || typeof body.key !== 'string') return json(res, 400, { error: 'Demande invalide' });
  const bypass = process.env.GEOPOLME_RELAIS_SANS_LICENCE === '1' && process.env.VERCEL !== '1';
  return json(res, 200, { valid: bypass || (await licenceOk(`${body.email}:${body.key}`)) });
}
