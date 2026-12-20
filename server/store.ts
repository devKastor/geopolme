import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunFile, RunSummary } from '../shared/types';
import { HOME } from './config';

const RUNS = path.join(HOME, 'recherches');
const REPORTS = path.join(HOME, 'signalements.jsonl');
const DEMO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo', 'demo.json');

const ID = /^[a-z0-9-]{4,64}$/;

export function saveRun(file: RunFile): void {
  fs.mkdirSync(RUNS, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(RUNS, `${file.state.id}.json`), JSON.stringify(file), { mode: 0o600 });
}

function summary(f: RunFile, demo = false): RunSummary {
  return {
    id: f.state.id,
    question: f.state.question,
    createdAt: f.state.createdAt,
    status: f.state.status,
    confirmed: f.state.claims.filter((c) => c.status === 'confirmee').length,
    demo,
  };
}

export function listRuns(): RunSummary[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(RUNS).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: RunSummary[] = [];
  for (const n of names) {
    try {
      out.push(summary(JSON.parse(fs.readFileSync(path.join(RUNS, n), 'utf8')) as RunFile));
    } catch {
      // Fichier abîmé : ignoré.
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function loadRun(id: string): RunFile | null {
  if (!ID.test(id)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(RUNS, `${id}.json`), 'utf8')) as RunFile;
  } catch {
    return null;
  }
}

export function deleteRun(id: string): boolean {
  if (!ID.test(id)) return false;
  try {
    fs.unlinkSync(path.join(RUNS, `${id}.json`));
    return true;
  } catch {
    return false;
  }
}

// La démo existe en français (demo.json) et en anglais (demo.en.json).
export function demoRun(lang: 'fr' | 'en' = 'fr'): RunFile | null {
  for (const f of lang === 'en' ? [DEMO.replace(/\.json$/, '.en.json'), DEMO] : [DEMO]) {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8')) as RunFile;
    } catch {
      /* fichier suivant */
    }
  }
  return null;
}

export function addReport(report: { runId: string; claimId: string; reason: string }): void {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.appendFileSync(REPORTS, `${JSON.stringify({ ...report, at: new Date().toISOString() })}\n`, { mode: 0o600 });
}
