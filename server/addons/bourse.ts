import { L } from '../i18n';
import { z } from 'zod';
import { HttpError } from '../http';
import { wmJson } from '../sources/wikimedia';
import { netFetch } from '../host/node';

// Module Bourse, côté serveur.
// - Le symbole d'une société vient de Wikidata (P414 place boursière, qualificatif P249 symbole).
// - Les cours viennent de Yahoo Finance : un service NON OFFICIEL, sans contrat, toléré pour un usage
//   personnel. À remplacer par un fournisseur à clé (voir docs/ANGLES-MORTS.md) avant toute diffusion.

export interface Ticker {
  exchange: string;
  symbol: string; // tel que la place le cote
  yahoo: string | null; // symbole chez le fournisseur de cours
}

// Suffixe Yahoo selon le nom (anglais) de la place boursière dans Wikidata.
const SUFFIX: [RegExp, string][] = [
  [/nasdaq|new york stock exchange|nyse|otc/i, ''],
  [/euronext amsterdam|amsterdam stock exchange/i, '.AS'],
  [/euronext paris/i, '.PA'],
  [/euronext brussels/i, '.BR'],
  [/euronext milan|borsa italiana/i, '.MI'],
  [/tokyo stock exchange/i, '.T'],
  [/frankfurt|xetra|deutsche b[öo]rse/i, '.DE'],
  [/hong kong/i, '.HK'],
  [/korea exchange|kospi/i, '.KS'],
  [/taiwan stock exchange/i, '.TW'],
  [/taipei exchange|gretai|tpex/i, '.TWO'],
  [/shanghai stock exchange/i, '.SS'],
  [/shenzhen stock exchange/i, '.SZ'],
  [/london stock exchange/i, '.L'],
  [/six swiss|swiss exchange/i, '.SW'],
  [/toronto stock exchange/i, '.TO'],
  [/australian securities exchange/i, '.AX'],
  [/national stock exchange of india/i, '.NS'],
  [/bombay stock exchange/i, '.BO'],
  [/b3|bovespa/i, '.SA'],
  [/moscow exchange/i, '.ME'],
  [/saudi|tadawul/i, '.SR'],
];

export function yahooSymbol(exchange: string, symbol: string): string | null {
  const hit = SUFFIX.find(([re]) => re.test(exchange));
  if (!hit) return null;
  const sym = symbol.trim().toUpperCase().replace(/\s+/g, '-');
  if (!/^[A-Z0-9.-]{1,12}$/.test(sym)) return null;
  // Hong Kong cote sur 4 chiffres (« 0700.HK »).
  if (hit[1] === '.HK' && /^\d+$/.test(sym)) return `${sym.padStart(4, '0')}.HK`;
  return `${sym}${hit[1]}`;
}

type Claims = Record<string, { mainsnak?: { datavalue?: { value?: { id?: string } } }; qualifiers?: Record<string, { datavalue?: { value?: unknown } }[]>; rank?: string }[]>;

const tickerCache = new Map<string, Ticker[]>();
const exchangeLabel = new Map<string, string>();

function wd(params: Record<string, string>): URL {
  const u = new URL('https://www.wikidata.org/w/api.php');
  for (const [k, v] of Object.entries({ ...params, format: 'json' })) u.searchParams.set(k, v);
  return u;
}

// Cotations de plusieurs sociétés en deux appels Wikidata (50 entités au plus par appel).
export async function tickersOf(qids: string[]): Promise<Record<string, Ticker[]>> {
  const ids = [...new Set(qids)].slice(0, 50);
  if (!ids.length || ids.some((q) => !/^Q\d{1,12}$/.test(q))) throw new HttpError(400, L('Identifiants Wikidata invalides.', 'Invalid Wikidata ids.'));
  const todo = ids.filter((q) => !tickerCache.has(q));
  if (todo.length) {
    const j = (await wmJson(wd({ action: 'wbgetentities', ids: todo.join('|'), props: 'claims' }))) as { entities?: Record<string, { claims?: Claims }> };
    const raw = new Map<string, { ex: string; sym: string }[]>();
    for (const q of todo) {
      const listings = (j.entities?.[q]?.claims?.P414 ?? []).filter((c) => c.rank !== 'deprecated');
      raw.set(
        q,
        listings
          .map((c) => ({ ex: c.mainsnak?.datavalue?.value?.id ?? '', sym: c.qualifiers?.P249?.[0]?.datavalue?.value }))
          .filter((x): x is { ex: string; sym: string } => /^Q\d+$/.test(x.ex) && typeof x.sym === 'string'),
      );
    }
    const missing = [...new Set([...raw.values()].flat().map((x) => x.ex))].filter((id) => !exchangeLabel.has(id)).slice(0, 50);
    if (missing.length) {
      const l = (await wmJson(wd({ action: 'wbgetentities', ids: missing.join('|'), props: 'labels', languages: 'en' }))) as {
        entities?: Record<string, { labels?: { en?: { value: string } } }>;
      };
      for (const id of missing) exchangeLabel.set(id, l.entities?.[id]?.labels?.en?.value ?? '');
    }
    for (const [q, list] of raw) {
      tickerCache.set(
        q,
        list.map((x) => {
          const exchange = exchangeLabel.get(x.ex) ?? '';
          return { exchange, symbol: x.sym, yahoo: yahooSymbol(exchange, x.sym) };
        }),
      );
    }
  }
  return Object.fromEntries(ids.map((q) => [q, tickerCache.get(q) ?? []]));
}

// ---------- Cours ----------

export const RANGES = ['1y', '5y', '10y', 'max'] as const;
const SymbolSchema = z.string().regex(/^[A-Za-z0-9.^=-]{1,20}$/);

export interface Series {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  points: [number, number][]; // [horodatage ms, clôture]
}

const ChartSchema = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          meta: z.object({ symbol: z.string(), currency: z.string().nullish(), longName: z.string().nullish(), shortName: z.string().nullish(), fullExchangeName: z.string().nullish() }),
          timestamp: z.array(z.number()).optional(),
          indicators: z.object({ quote: z.array(z.object({ close: z.array(z.number().nullable()).optional() })) }),
        }),
      )
      .nullable(),
  }),
});

const seriesCache = new Map<string, { at: number; s: Series }>();

export async function series(symbolRaw: string, range: (typeof RANGES)[number]): Promise<Series> {
  const ok = SymbolSchema.safeParse(symbolRaw);
  if (!ok.success) throw new HttpError(400, L('Symbole boursier invalide.', 'Invalid ticker.'));
  const symbol = ok.data.toUpperCase();
  const key = `${symbol}|${range}`;
  const hit = seriesCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.s;
  const u = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  u.searchParams.set('range', range);
  u.searchParams.set('interval', range === '1y' ? '1d' : range === '5y' ? '1wk' : '1mo');
  const res = await netFetch(u, { headers: { 'user-agent': 'GeopolMe/0.1 (prototype local)' }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 404) throw new HttpError(404, L(`Aucun cours pour ${symbol}.`, `No prices for ${symbol}.`));
  if (!res.ok) throw new HttpError(502, L(`Cours indisponibles (${res.status}).`, `Prices unavailable (${res.status}).`));
  const r = ChartSchema.parse(await res.json()).chart.result?.[0];
  if (!r?.timestamp) throw new HttpError(404, L(`Aucun cours pour ${symbol}.`, `No prices for ${symbol}.`));
  const close = r.indicators.quote[0]?.close ?? [];
  const points: [number, number][] = [];
  r.timestamp.forEach((t, i) => {
    const c = close[i];
    if (typeof c === 'number' && Number.isFinite(c)) points.push([t * 1000, c]);
  });
  const s: Series = { symbol, name: r.meta.longName ?? r.meta.shortName ?? symbol, currency: r.meta.currency ?? '', exchange: r.meta.fullExchangeName ?? '', points };
  seriesCache.set(key, { at: Date.now(), s });
  return s;
}

export function rangeOf(v: string | null): (typeof RANGES)[number] {
  return (RANGES as readonly string[]).includes(v ?? '') ? (v as (typeof RANGES)[number]) : '5y';
}
