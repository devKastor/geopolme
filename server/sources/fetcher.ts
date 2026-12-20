import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

// Les adresses des pages à lire viennent des modèles et des sources : on refuse le réseau
// local (routeur, imprimante, services de la machine) pour qu'une page piégée ne puisse
// pas faire lire autre chose que le Web public.

function v4Private(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export function isPrivateAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true;
  const x = ip.toLowerCase();
  if (x === '::' || x === '::1') return true;
  const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(x)) return true;
  return /^(f[cd]|fe[89ab]|ff|2001:db8)/.test(x);
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

function guardedLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb): void {
  dns.lookup(hostname, { all: true, family: options.family ?? 0 }, (err, addrs) => {
    if (err) return cb(err, '');
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
      return cb(Object.assign(new Error(`Adresse refusée (réseau privé) : ${hostname}`), { code: 'EPRIVATE' }), '');
    }
    if (options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

export interface FetchedPage {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('Adresse invalide');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Seuls http et https sont permis');
  if (u.username || u.password) throw new Error('Adresse avec identifiants refusée');
  if (u.port && u.port !== '80' && u.port !== '443') throw new Error('Port refusé');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host)) throw new Error('Adresse refusée (réseau privé)');
  if (/^(localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i.test(host)) throw new Error('Nom local refusé');
  return u;
}

function decodeBody(buf: Buffer, contentType: string): string {
  let charset = /charset=([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.subarray(0, 4096).toString('latin1'))?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export function getOnce(u: URL, maxBytes: number, timeoutMs: number): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve0, reject0) => {
    // Une seule issue, et un délai ferme : une page coupée en plein transfert (surtout compressée)
    // n'émet parfois rien sur la requête, et la recherche attendait alors pour toujours.
    let done = false;
    const finish = () => { done = true; clearTimeout(deadline); };
    const resolve = (v: { status: number; headers: http.IncomingHttpHeaders; body: Buffer }) => { if (!done) { finish(); resolve0(v); } };
    const reject = (e: unknown) => { if (!done) { finish(); reject0(e); } };
    const deadline = setTimeout(() => { reject(new Error('Délai dépassé')); req.destroy(); }, timeoutMs * 2);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(
      u,
      {
        lookup: guardedLookup as never,
        timeout: timeoutMs,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; GeopolMe/0.1; prototype local)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'fr,en;q=0.8',
        },
      },
      (res) => {
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        stream.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        stream.on('error', reject);
        res.on('error', reject);
        res.on('close', () => { if (!res.complete) reject(new Error('Transfert interrompu')); });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
    req.on('error', reject);
  });
}

export async function safeGet(raw: string, opts: { maxBytes?: number; timeoutMs?: number } = {}): Promise<FetchedPage> {
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  let u = checkUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    const res = await getOnce(u, maxBytes, timeoutMs);
    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      u = checkUrl(new URL(loc, u).toString());
      continue;
    }
    const contentType = String(res.headers['content-type'] ?? '');
    return { url: u.toString(), status: res.status, contentType, body: decodeBody(res.body, contentType) };
  }
  throw new Error('Trop de redirections');
}
