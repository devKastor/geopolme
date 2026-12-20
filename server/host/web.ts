// Hôte web : le moteur tourne dans le navigateur de l'utilisateur.
// Documents dans IndexedDB (copie en mémoire pour les lectures), sources publiques par le relais
// (le navigateur ne peut pas lire n'importe quel site), clés d'IA appelées directement depuis le navigateur.
import type { RunFile } from '../../shared/types';
import type { FetchedPage } from '../sources/fetcher';

export const HOME = 'indexeddb:geopolme';
const RELAY = '/api/relais';

// ---------- Licence (envoyée au relais seulement) ----------

const LICENCE_KEY = 'geopolme.licence';
export interface Licence {
  email: string;
  key: string;
}
export function licence(): Licence | null {
  try {
    const l = JSON.parse(localStorage.getItem(LICENCE_KEY) ?? 'null') as Licence | null;
    return l?.email && l?.key ? l : null;
  } catch {
    return null;
  }
}
export function setLicence(l: Licence | null): void {
  if (l) localStorage.setItem(LICENCE_KEY, JSON.stringify(l));
  else localStorage.removeItem(LICENCE_KEY);
}

// ---------- Documents ----------

const mem = new Map<string, unknown>();
let db: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('geopolme', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('docs');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function persist(name: string, value: unknown | undefined): void {
  if (!db) return;
  const tx = db.transaction('docs', 'readwrite');
  if (value === undefined) tx.objectStore('docs').delete(name);
  else tx.objectStore('docs').put(value, name);
  tx.onerror = () => console.error('Écriture locale refusée :', name, tx.error);
}

function checkName(name: string): string {
  if (!/^[a-z0-9][a-z0-9._/-]*$/.test(name) || name.includes('..')) throw new Error(`Nom de document invalide : ${name}`);
  return name;
}

export const docs = {
  read(name: string): unknown {
    const v = mem.get(checkName(name));
    return v === undefined ? null : structuredClone(v);
  },
  write(name: string, data: unknown): void {
    const v = structuredClone(data);
    mem.set(checkName(name), v);
    persist(name, v);
  },
  list(dir: string): string[] {
    const prefix = `${checkName(dir)}/`;
    return [...mem.keys()].filter((k) => k.startsWith(prefix) && k.endsWith('.json') && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length, -5));
  },
  remove(name: string): boolean {
    const had = mem.delete(checkName(name));
    persist(name, undefined);
    return had;
  },
  append(name: string, line: string): void {
    const prev = (mem.get(checkName(name)) as string | undefined) ?? '';
    docs.write(name, `${prev}${line}\n`);
  },
};

// ---------- Démo ----------

const demos: Partial<Record<'fr' | 'en', RunFile>> = {};

export function demoFile(lang: 'fr' | 'en'): RunFile | null {
  return structuredClone(demos[lang] ?? demos.fr ?? null);
}

export function hasDemo(): boolean {
  return !!demos.fr;
}

// À attendre avant le premier appel : recharge les documents et la démo.
export async function ready(): Promise<void> {
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction('docs', 'readonly');
      const req = tx.objectStore('docs').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        mem.set(String(c.key), c.value);
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    // Navigation privée ou stockage refusé : tout reste en mémoire le temps de la visite.
    console.warn('Stockage local indisponible :', err);
    db = null;
  }
  await Promise.all(
    (['fr', 'en'] as const).map(async (l) => {
      try {
        const r = await fetch(new URL(l === 'en' ? 'demo.en.json' : 'demo.json', document.baseURI));
        if (r.ok) demos[l] = (await r.json()) as RunFile;
      } catch {
        /* pas de démo */
      }
    }),
  );
}

// ---------- Hasard et empreinte ----------

export function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// SHA-256 synchrone (crypto.subtle n'existe qu'en asynchrone), pour l'empreinte des récits.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const len = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(len);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
  view.setUint32(len - 4, (msg.length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------- Réseau : tout passe par le relais ----------

async function relay(url: string, timeoutMs: number, signal?: AbortSignal | null): Promise<Response> {
  const l = licence();
  if (!l) throw new Error('Licence requise');
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(`${RELAY}?url=${encodeURIComponent(url)}`, {
    headers: { 'x-geopolme-licence': `${l.email}:${l.key}` },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Relais : erreur ${res.status}`);
  }
  return res;
}

// Même forme que fetch pour les sources publiques (GET seulement). Le statut d'origine vient de l'en-tête du relais.
export const netFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (init?.method && init.method !== 'GET') throw new Error('Le relais ne fait que des lectures');
  const res = await relay(url, 30_000, init?.signal);
  return new Response(res.body, { status: Number(res.headers.get('x-relais-status') ?? 200), headers: { 'content-type': res.headers.get('content-type') ?? '' } });
};

export async function safeGet(raw: string, opts: { maxBytes?: number; timeoutMs?: number } = {}): Promise<FetchedPage> {
  const res = await relay(raw, (opts.timeoutMs ?? 15_000) + 5_000);
  return {
    url: res.headers.get('x-relais-url') ?? raw,
    status: Number(res.headers.get('x-relais-status') ?? 200),
    contentType: res.headers.get('content-type') ?? '',
    body: await res.text(),
  };
}

// ---------- Langue : une seule par page (changer de langue recharge la page) ----------

let current: 'fr' | 'en' | undefined;
export const langStore = {
  get: (): 'fr' | 'en' | undefined => current,
  run: <T>(lang: 'fr' | 'en', fn: () => T): T => {
    current = lang;
    return fn();
  },
};
