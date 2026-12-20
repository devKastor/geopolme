import type { RunFile, RunSummary } from '../shared/types';
import { demoFile, docs } from './host/node';

const RUNS = 'recherches';
const REPORTS = 'signalements.jsonl';

const ID = /^[a-z0-9-]{4,64}$/;

export function saveRun(file: RunFile): void {
  docs.write(`${RUNS}/${file.state.id}.json`, file);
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
  const out: RunSummary[] = [];
  for (const id of docs.list(RUNS)) {
    try {
      out.push(summary(docs.read(`${RUNS}/${id}.json`) as RunFile));
    } catch {
      // Document abîmé : ignoré.
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function loadRun(id: string): RunFile | null {
  if (!ID.test(id)) return null;
  return docs.read(`${RUNS}/${id}.json`) as RunFile | null;
}

export function deleteRun(id: string): boolean {
  if (!ID.test(id)) return false;
  return docs.remove(`${RUNS}/${id}.json`);
}

export function demoRun(lang: 'fr' | 'en' = 'fr'): RunFile | null {
  return demoFile(lang);
}

export function addReport(report: { runId: string; claimId: string; reason: string }): void {
  docs.append(REPORTS, JSON.stringify({ ...report, at: new Date().toISOString() }));
}
