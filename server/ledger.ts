import fs from 'node:fs';
import path from 'node:path';
import type { Ledger, ModelUsage } from '../shared/types';
import { HOME } from './config';

// Registre de consommation : chaque appel à un modèle, cumulé par jour et par modèle.
// Il reste sur cet ordinateur et ne contient ni question ni texte, seulement des nombres.
const FILE = path.join(HOME, 'consommation.json');

// Relu sur le disque à chaque fois : deux serveurs ouverts en même temps ne s'effacent pas l'un l'autre.
export function readLedger(): Ledger {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Ledger;
  } catch {
    return {};
  }
}

// Ajoute un appel à un cumul ; un prix inconnu rend le coût inconnu.
export function addUsage(into: ModelUsage | undefined, input: number, output: number, cost: number | null): ModelUsage {
  const u = into ?? { calls: 0, input: 0, output: 0, costUsd: 0 };
  u.calls += 1;
  u.input += input;
  u.output += output;
  u.costUsd = u.costUsd === null || cost === null ? null : Math.round((u.costUsd + cost) * 1e6) / 1e6;
  return u;
}

export function record(model: string, input: number, output: number, cost: number | null, day = new Date().toISOString().slice(0, 10)): void {
  if (input === 0 && output === 0) return;
  const l = readLedger();
  const d = (l[day] ??= {});
  d[model] = addUsage(d[model], input, output, cost);
  try {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    fs.writeFileSync(FILE, JSON.stringify(l), { mode: 0o600 });
  } catch (err) {
    console.error('Consommation non enregistrée :', err);
  }
}
