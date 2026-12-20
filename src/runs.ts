import { applyEvent, emptyRun } from '../shared/reduce';
import type { RunFile, RunMeta, TimedEvent } from '../shared/types';
import { api, follow } from './api';
import { app, invalidate } from './app';
import { announce, toast } from './dom';
import { countByStatus } from './model';
import { Replay } from './replay';

let unfollow: (() => void) | null = null;
let replay: Replay | null = null;
const endListeners: (() => void)[] = [];

export function onRunEnd(fn: () => void): void {
  endListeners.push(fn);
}

function closeCurrent(): void {
  unfollow?.();
  unfollow = null;
  replay?.stop();
  replay = null;
}

function begin(meta: RunMeta, mode: 'live' | 'replay' | 'static'): void {
  closeCurrent();
  app.run = emptyRun(meta);
  app.mode = mode;
  app.selection = null;
  if (app.panel === 'details') app.panel = null;
  app.filters.years = null;
  app.hidden.clear();
  invalidate('run', 'selection', 'panel', 'filters');
}

function apply(te: TimedEvent): void {
  if (!app.run) return;
  applyEvent(app.run, te.e, te.t);
  invalidate('run');
}

function finished(): void {
  const r = app.run;
  if (!r) return;
  if (app.mode === 'live') {
    const n = countByStatus(r);
    const msg =
      r.status === 'fini'
        ? `Recherche terminée : ${n.confirmee} lien(s) confirmé(s), ${n.mention} mention(s), ${n.rejetee} écarté(s).`
        : r.status === 'arrete'
          ? 'Recherche arrêtée. Les liens déjà vérifiés restent sur la carte.'
          : `La recherche s’est arrêtée sur une erreur : ${r.message ?? 'inconnue'}`;
    toast(msg, r.status === 'erreur');
    announce(msg);
    api.state().then((s) => {
      app.server = s;
      invalidate('server');
    }).catch(() => {});
  }
  app.mode = 'static';
  invalidate('run');
  for (const fn of endListeners) fn();
}

export function startLive(id: string, meta: RunMeta): void {
  begin(meta, 'live');
  unfollow = follow(id, apply, finished);
}

// Une recherche enregistrée se rejoue : la carte se construit comme en direct.
export function openRecorded(file: RunFile, speed = 1): void {
  const first = file.events.find((te) => te.e.type === 'run');
  const meta: RunMeta = first && first.e.type === 'run' ? first.e.run : file.state;
  begin({ ...meta, demo: file.state.demo ?? meta.demo }, 'replay');
  app.speed = speed;
  replay = new Replay(file.events, apply, () => {
    replay = null;
    if (app.run && file.state.demo) app.run.demo = file.state.demo;
    finished();
  }, speed);
  replay.start();
}

export function skipReplay(): void {
  replay?.skip();
}

export function isReplaying(): boolean {
  return !!replay?.running;
}

export function stopLive(): void {
  if (app.mode === 'live' && app.run) api.stopRun(app.run.id).catch((err: Error) => toast(err.message, true));
}

export function clearRun(): void {
  closeCurrent();
  app.run = null;
  app.mode = null;
  app.selection = null;
  app.panel = app.panel === 'details' ? null : app.panel;
  invalidate('run', 'selection', 'panel');
}
