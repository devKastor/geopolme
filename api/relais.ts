// Relais de la version web (fonction Vercel) : lit une page publique pour le navigateur, qui ne peut pas
// lire n'importe quel site lui-même. Réservé aux licences valides. Ne voit jamais les clés d'IA.
// Mêmes protections que la version locale (safeGet) : http(s) seulement, aucune adresse privée
// (vérifiée à la résolution DNS), redirections revérifiées, taille et délai limités.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { safeGet } from '../server/sources/fetcher.js';

const VALIDATE = process.env.KASTOR_LICENCE_API ?? 'https://kastor.ca/api/license/validate';
const LICENCE_TTL = 10 * 60_000;
const WINDOW = 10 * 60_000;
const MAX_PER_WINDOW = 800; // une recherche lit environ 100 à 300 pages

// shortcut: caches et compteurs par instance de la fonction ; à passer dans un stockage partagé si l'abus devient réel.
const licences = new Map<string, { ok: boolean; at: number }>();
const counters = new Map<string, { n: number; since: number }>();

export async function licenceOk(header: string): Promise<boolean> {
  const i = header.lastIndexOf(':');
  if (i < 3) return false;
  const email = header.slice(0, i).trim().toLowerCase();
  const key = header.slice(i + 1).trim().toUpperCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^GEO-PRO-[A-F0-9]{8}$/.test(key)) return false;
  const id = `${email}:${key}`;
  const hit = licences.get(id);
  if (hit && Date.now() - hit.at < LICENCE_TTL) return hit.ok;
  let ok = false;
  try {
    const r = await fetch(VALIDATE, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appId: 'geopolme', email, licenseKey: key }),
      signal: AbortSignal.timeout(8_000),
    });
    ok = r.ok && ((await r.json()) as { valid?: boolean }).valid === true;
  } catch {
    // kastor.ca injoignable : on garde la dernière réponse connue plutôt que de couper une recherche en cours.
    if (hit) return hit.ok;
  }
  licences.set(id, { ok, at: Date.now() });
  return ok;
}

function allowed(id: string): boolean {
  const now = Date.now();
  const c = counters.get(id);
  if (!c || now - c.since > WINDOW) {
    counters.set(id, { n: 1, since: now });
    return true;
  }
  c.n += 1;
  return c.n <= MAX_PER_WINDOW;
}

function fail(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error }));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') return fail(res, 405, 'GET seulement');
  // Même site seulement : un autre site ne peut pas se servir du relais avec la licence d'un visiteur.
  const site = String(req.headers['sec-fetch-site'] ?? '');
  if (site && site !== 'same-origin') return fail(res, 403, 'Origine refusée');
  const header = String(req.headers['x-geopolme-licence'] ?? '');
  const bypass = process.env.GEOPOLME_RELAIS_SANS_LICENCE === '1' && process.env.VERCEL !== '1';
  if (!bypass && !(await licenceOk(header))) return fail(res, 401, 'Licence invalide ou expirée');
  if (!allowed(header.toLowerCase())) return fail(res, 429, 'Trop de pages lues, réessayez dans quelques minutes');
  const target = new URL(req.url ?? '/', 'http://relais').searchParams.get('url') ?? '';
  if (!target || target.length > 2000) return fail(res, 400, 'Adresse manquante');
  try {
    const page = await safeGet(target, { maxBytes: 3_000_000, timeoutMs: 20_000 });
    const type = page.contentType.split(';')[0].trim() || 'text/plain';
    res.writeHead(200, {
      'content-type': `${type}; charset=utf-8`,
      'x-relais-status': String(page.status),
      'x-relais-url': page.url,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // Le corps n'est jamais affiché tel quel : le moteur l'analyse comme du texte.
      'content-security-policy': "default-src 'none'; sandbox",
    });
    res.end(page.body);
  } catch (err) {
    fail(res, 502, err instanceof Error ? err.message : 'Lecture impossible');
  }
}
