import { L } from '../i18n';
import { z } from 'zod';
import { netFetch } from '../host/node';

// GDELT : actualité mondiale, libre pour tout usage (citer la source).
// Une requête toutes les 5 secondes au plus, pour toute l'application.

const ArticleSchema = z.object({
  url: z.string(),
  title: z.string().optional().default(''),
  seendate: z.string().optional(),
  domain: z.string().optional(),
  language: z.string().optional(),
  sourcecountry: z.string().optional(),
});
export type GdeltArticle = z.infer<typeof ArticleSchema>;

let chain: Promise<unknown> = Promise.resolve();
let nextAt = 0;
let pausedUntil = 0;

export function gdeltPaused(): boolean {
  return Date.now() < pausedUntil;
}

export function cleanQuery(q: string): string | null {
  const words = q
    .replace(/[^\p{L}\p{N}\s"-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.replace(/"/g, '').length >= 3)
    .slice(0, 6);
  return words.length ? words.join(' ') : null;
}

export function gdeltDay(seendate?: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(seendate ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function gdeltArticles(query: string, max = 10, signal?: AbortSignal): Promise<{ articles: GdeltArticle[]; note?: string }> {
  const q = cleanQuery(query);
  if (!q) return Promise.resolve({ articles: [], note: L('requête vide', 'empty query') });
  const run = async () => {
    if (gdeltPaused()) return { articles: [], note: L('GDELT en pause (limite atteinte)', 'GDELT paused (rate limit)') };
    const wait = nextAt - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    nextAt = Date.now() + 5_500;
    if (signal?.aborted) return { articles: [] };
    const u = new URL('https://api.gdeltproject.org/api/v2/doc/doc');
    u.searchParams.set('query', q);
    u.searchParams.set('mode', 'artlist');
    u.searchParams.set('format', 'json');
    u.searchParams.set('maxrecords', String(Math.min(max, 50)));
    u.searchParams.set('sort', 'hybridrel');
    try {
      const res = await netFetch(u, { headers: { 'user-agent': 'GeopolMe/0.1 (prototype local)' }, signal: AbortSignal.timeout(25_000) });
      const text = await res.text();
      if (res.status === 429) {
        pausedUntil = Date.now() + 120_000;
        return { articles: [], note: L('GDELT refuse pour l’instant (trop de requêtes)', 'GDELT refuses for now (too many requests)') };
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return { articles: [], note: `GDELT : ${text.slice(0, 120)}` };
      }
      const list = (json as { articles?: unknown[] }).articles ?? [];
      return { articles: list.map((a) => ArticleSchema.safeParse(a)).flatMap((r) => (r.success ? [r.data] : [])) };
    } catch {
      return { articles: [], note: L('GDELT injoignable', 'GDELT unreachable') };
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}
