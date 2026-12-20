// Relais de la version web : lit une page publique pour le navigateur, qui ne peut pas lire
// n'importe quel site lui-même. Réservé aux licences valides. Ne voit jamais les clés d'IA.
// Écrit avec fetch seulement : tourne sur Cloudflare (Pages Functions) comme dans le serveur de dev.
// Protections : http(s) sur les ports 80/443, aucun nom ni adresse privée, redirections revérifiées,
// taille et délai limités. Sur Cloudflare, fetch ne peut de toute façon pas joindre un réseau privé.

const VALIDATE = 'https://kastor.ca/api/license/validate';
const LICENCE_TTL = 10 * 60_000;
const WINDOW = 10 * 60_000;
const MAX_PER_WINDOW = 800; // une recherche lit environ 100 à 300 pages
const MAX_BYTES = 3_000_000;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

export interface RelaisOptions {
  /** Développement local seulement : saute la vérification de licence. */
  bypass?: boolean;
}

// shortcut: caches et compteurs par instance ; à passer dans un stockage partagé (KV) si l'abus devient réel.
const licences = new Map<string, { ok: boolean; at: number }>();
const counters = new Map<string, { n: number; since: number }>();
const tries = new Map<string, { n: number; since: number }>();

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

function underLimit(map: Map<string, { n: number; since: number }>, id: string, max: number): boolean {
  const now = Date.now();
  const c = map.get(id);
  if (!c || now - c.since > WINDOW) {
    map.set(id, { n: 1, since: now });
    return true;
  }
  c.n += 1;
  return c.n <= max;
}

function privateIPv4(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/** Refuse ce qui ne doit jamais sortir du relais ; renvoie le motif, ou null si l'adresse est permise. */
export function refusal(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'Adresse invalide';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Protocole refusé';
  if (u.port && u.port !== '80' && u.port !== '443') return 'Port refusé';
  if (u.username || u.password) return 'Adresse refusée';
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || h === 'localhost' || /\.(localhost|local|internal|lan|home|arpa)$/.test(h)) return 'Adresse refusée (réseau privé)';
  if (h.startsWith('[') || h.includes(':')) return 'Adresse refusée (IPv6)';
  if (privateIPv4(h) || /^\d+$/.test(h) || /^0x/i.test(h)) return 'Adresse refusée (réseau privé)';
  return null;
}

async function readCapped(r: Response): Promise<string> {
  if (!r.body) return '';
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('Page trop lourde');
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(all);
}

/** Lit une page publique en revérifiant chaque redirection. */
export async function relaisGet(target: string): Promise<{ status: number; url: string; contentType: string; body: string }> {
  let url = target;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const why = refusal(url);
    if (why) throw new Error(why);
    const r = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { 'user-agent': 'GeopolMe/1.0 (+https://github.com/devKastor/geopolme)', accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      url = new URL(r.headers.get('location')!, url).toString();
      await r.body?.cancel();
      continue;
    }
    return { status: r.status, url, contentType: r.headers.get('content-type') ?? 'text/plain', body: await readCapped(r) };
  }
  throw new Error('Trop de redirections');
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// Même site seulement : un autre site ne peut pas se servir du relais avec la licence d'un visiteur.
function crossSite(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site') ?? '';
  return site !== '' && site !== 'same-origin';
}

export async function handleRelais(req: Request, opts: RelaisOptions = {}): Promise<Response> {
  if (req.method !== 'GET') return json(405, { error: 'GET seulement' });
  if (crossSite(req)) return json(403, { error: 'Origine refusée' });
  const header = req.headers.get('x-geopolme-licence') ?? '';
  if (!opts.bypass && !(await licenceOk(header))) return json(401, { error: 'Licence invalide ou expirée' });
  if (!underLimit(counters, header.toLowerCase(), MAX_PER_WINDOW)) return json(429, { error: 'Trop de pages lues, réessayez dans quelques minutes' });
  const target = new URL(req.url).searchParams.get('url') ?? '';
  if (!target || target.length > 2000) return json(400, { error: 'Adresse manquante' });
  try {
    const page = await relaisGet(target);
    const type = page.contentType.split(';')[0].trim() || 'text/plain';
    return new Response(page.body, {
      status: 200,
      headers: {
        'content-type': `${type}; charset=utf-8`,
        'x-relais-status': String(page.status),
        'x-relais-url': page.url,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        // Le corps n'est jamais affiché tel quel : le moteur l'analyse comme du texte.
        'content-security-policy': "default-src 'none'; sandbox",
      },
    });
  } catch (err) {
    return json(502, { error: err instanceof Error ? err.message : 'Lecture impossible' });
  }
}

/** Vérifie une licence pour l'écran d'activation (même contrôle que le relais). */
export async function handleLicence(req: Request, opts: RelaisOptions = {}): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST seulement' });
  if (crossSite(req)) return json(403, { error: 'Origine refusée' });
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  if (!underLimit(tries, ip, 20)) return json(429, { error: 'Trop d’essais, réessayez plus tard.' });
  let body: { email?: unknown; key?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 2000) throw new Error('trop long');
    body = JSON.parse(raw || '{}') as { email?: unknown; key?: unknown };
  } catch {
    return json(400, { error: 'Demande invalide' });
  }
  if (typeof body.email !== 'string' || typeof body.key !== 'string') return json(400, { error: 'Demande invalide' });
  return json(200, { valid: opts.bypass === true || (await licenceOk(`${body.email}:${body.key}`)) });
}
