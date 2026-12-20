import type { Ledger, ModelUsage } from './types';

// Cumul par modèle depuis un jour donné (inclus) ; null : depuis toujours.
export function sumLedger(ledger: Ledger, fromDay: string | null): Record<string, ModelUsage> {
  const out: Record<string, ModelUsage> = {};
  for (const [day, models] of Object.entries(ledger)) {
    if (fromDay && day < fromDay) continue;
    for (const [model, u] of Object.entries(models)) {
      const t = (out[model] ??= { calls: 0, input: 0, output: 0, costUsd: 0 });
      t.calls += u.calls;
      t.input += u.input;
      t.output += u.output;
      t.costUsd = t.costUsd === null || u.costUsd === null ? null : t.costUsd + u.costUsd;
    }
  }
  return out;
}

// Total de plusieurs modèles ; le coût devient inconnu si un seul l'est.
export function total(list: ModelUsage[]): ModelUsage {
  return list.reduce<ModelUsage>(
    (t, u) => ({ calls: t.calls + u.calls, input: t.input + u.input, output: t.output + u.output, costUsd: t.costUsd === null || u.costUsd === null ? null : t.costUsd + u.costUsd }),
    { calls: 0, input: 0, output: 0, costUsd: 0 },
  );
}
