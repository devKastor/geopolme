import { L } from '../i18n';
import type { Estimate, ModelRef } from '../../shared/types';
import { refLabel, type Config } from '../config';
import { isLocal, KNOWN_PRICES } from '../llm/providers';

export interface ResolvedTeam {
  chef: ModelRef;
  chercheurs: ModelRef[];
  verificateur: ModelRef;
  contradicteur: ModelRef | null;
}

export function resolveTeam(cfg: Config, agentCount: number): ResolvedTeam {
  const t = cfg.team;
  if (!t.chef) throw new Error(L('Choisissez d’abord le modèle du chef dans les réglages.', 'Pick the lead’s model in Settings first.'));
  const chef = t.chef;
  const n = Math.min(Math.max(Math.round(agentCount), 1), 5);
  const chercheurs = Array.from({ length: n }, (_, i) => t.chercheurs[i] ?? t.chercheurs[0] ?? chef);
  return { chef, chercheurs, verificateur: t.verificateur ?? chef, contradicteur: t.contradicteur };
}

export function priceOf(cfg: Config, ref: ModelRef): { in: number; out: number } | null {
  const label = refLabel(ref);
  if (cfg.prices[label]) return cfg.prices[label];
  if (KNOWN_PRICES[label]) return KNOWN_PRICES[label];
  if (isLocal(ref.provider, cfg.providers[ref.provider]?.baseUrl)) return { in: 0, out: 0 };
  return null;
}

// Ordres de grandeur mesurés sur le prototype : à recalibrer avec les recherches réelles.
const PER_RESEARCHER = { in: 17_000, out: 4_500 };
const PER_VERIFY = { in: 14_000, out: 3_000 };
const CONTRADICT = { in: 18_000, out: 2_500 };

export function estimate(cfg: Config, agentCount: number): Estimate {
  const team = resolveTeam(cfg, agentCount);
  const parts: { ref: ModelRef; in: number; out: number }[] = [
    ...team.chercheurs.map((ref) => ({ ref, ...PER_RESEARCHER })),
    ...team.chercheurs.map(() => ({ ref: team.verificateur, ...PER_VERIFY })),
  ];
  if (team.contradicteur) parts.push({ ref: team.contradicteur, ...CONTRADICT });
  let cost = 0;
  const missing = new Set<string>();
  let free = true;
  for (const p of parts) {
    const price = priceOf(cfg, p.ref);
    if (!price) {
      missing.add(refLabel(p.ref));
      free = false;
      continue;
    }
    if (price.in > 0 || price.out > 0) free = false;
    cost += (p.in * price.in + p.out * price.out) / 1e6;
  }
  return {
    tokensIn: parts.reduce((s, p) => s + p.in, 0),
    tokensOut: parts.reduce((s, p) => s + p.out, 0),
    costUsd: missing.size ? null : Math.round(cost * 1000) / 1000,
    free: free && !missing.size,
    missingPrices: [...missing],
  };
}
