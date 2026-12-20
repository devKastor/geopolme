import { describe, expect, it } from 'vitest';
import { addUsage } from '../server/ledger';
import { sumLedger, total } from '../shared/usage';
import type { Ledger } from '../shared/types';

describe('consommation par modèle', () => {
  it('addUsage cumule les appels et rend le coût inconnu dès qu’un prix manque', () => {
    let u = addUsage(undefined, 1000, 200, 0.008);
    u = addUsage(u, 500, 100, 0.004);
    expect(u).toEqual({ calls: 2, input: 1500, output: 300, costUsd: 0.012 });
    expect(addUsage(u, 10, 10, null).costUsd).toBeNull();
  });

  it('sumLedger filtre par période et additionne par modèle', () => {
    const l: Ledger = {
      '2026-12-01': { 'anthropic:claude-opus-5-5': { calls: 1, input: 100, output: 10, costUsd: 0.1 } },
      '2026-12-18': { 'anthropic:claude-opus-5-5': { calls: 2, input: 200, output: 20, costUsd: 0.2 }, 'ollama:qwen2.5:3b': { calls: 5, input: 50, output: 5, costUsd: 0 } },
    };
    expect(sumLedger(l, '2026-12-10')['anthropic:claude-opus-5-5']).toEqual({ calls: 2, input: 200, output: 20, costUsd: 0.2 });
    const all = sumLedger(l, null);
    expect(all['anthropic:claude-opus-5-5'].calls).toBe(3);
    expect(total(Object.values(all))).toMatchObject({ calls: 8, input: 350, output: 35 });
  });
});
