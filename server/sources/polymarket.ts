import type { Market } from '../../shared/types';
import { netFetch } from '../host/node';

// Marchés de prédiction : du contexte, jamais une preuve. Lecture seule, sans compte.

interface RawMarket {
  id?: string;
  question?: string;
  outcomes?: string;
  outcomePrices?: string;
  volume?: string | number;
  endDate?: string;
  closed?: boolean;
  active?: boolean;
}
interface RawEvent {
  slug?: string;
  title?: string;
  closed?: boolean;
  active?: boolean;
  volume?: number;
  markets?: RawMarket[];
}

function yesPrice(m: RawMarket): number | null {
  try {
    const names = JSON.parse(m.outcomes ?? '[]') as string[];
    const prices = (JSON.parse(m.outcomePrices ?? '[]') as string[]).map(Number);
    const i = names.findIndex((n) => /^(yes|oui)$/i.test(n));
    const p = prices[i === -1 ? 0 : i];
    return Number.isFinite(p) ? p : null;
  } catch {
    return null;
  }
}

function plainText(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

// La recherche de Polymarket est large : on garde seulement les marchés qui nomment un mot-clé du sujet.
export async function searchMarkets(queries: string[], keywords: string[], signal?: AbortSignal): Promise<Market[]> {
  const out = new Map<string, Market>();
  const kws = keywords.map(plainText).filter((k) => k.length >= 4);
  for (const q of queries.slice(0, 3)) {
    if (signal?.aborted) break;
    const u = new URL('https://gamma-api.polymarket.com/public-search');
    u.searchParams.set('q', q.slice(0, 80));
    u.searchParams.set('limit_per_type', '8');
    try {
      const res = await netFetch(u, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) continue;
      const j = (await res.json()) as { events?: RawEvent[] };
      const events = (j.events ?? []).filter((e) => e.active && !e.closed).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
      for (const ev of events.slice(0, 4)) {
        const markets = (ev.markets ?? []).filter((m) => m.active !== false && !m.closed);
        markets.sort((a, b) => Number(b.volume ?? 0) - Number(a.volume ?? 0));
        for (const m of markets.slice(0, 2)) {
          if (!m.id || !m.question || out.has(m.id)) continue;
          const text = plainText(`${ev.title ?? ''} ${m.question}`);
          if (!kws.some((k) => text.includes(k))) continue;
          out.set(m.id, {
            id: m.id,
            question: m.question,
            url: `https://polymarket.com/event/${encodeURIComponent(ev.slug ?? '')}`,
            probability: yesPrice(m),
            volume: Number(m.volume ?? 0) || null,
            endDate: m.endDate?.slice(0, 10) ?? null,
          });
        }
      }
    } catch {
      // Service indisponible : la carte fonctionne sans.
    }
  }
  return [...out.values()].slice(0, 10);
}
