import type { Actor } from '../../shared/types';
import { STATIC, STATIC_MESSAGE } from '../api';
import { lang } from '../i18n';
import { app, invalidate, onRender, select } from '../app';
import { byId, clear, h } from '../dom';
import type { WorldMap } from '../map/map';
import { pairKey } from '../model';
import { recit } from './recit';
import { bourse } from './bourse';
import { chronologie } from './chronologie';
import { ADDON_API_VERSION, type AddonContext, type AddonHooks, type AddonModule, type Why } from './types';

// Modules fournis avec GeopolMe. Un module tiers s'ajoutera ici une fois le bac à sable prêt (docs/MODULES.md).
export const CATALOG: AddonModule[] = [chronologie, bourse, recit];

const KEY = 'geopolme.modules';
const DEFAULT_ON = ['chronologie'];

const active = new Map<string, AddonHooks>();
const listeners = new Map<string, Set<(d: unknown) => void>>();
let map: WorldMap | null = null;
let dockTab: string | null = null;

function enabledIds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : DEFAULT_ON;
  } catch {
    return DEFAULT_ON;
  }
}

export function isEnabled(id: string): boolean {
  return active.has(id);
}

async function answer<T>(res: Response): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Erreur ${res.status}`);
  return json as T;
}

function context(m: AddonModule): AddonContext {
  return {
    get run() {
      return app.run;
    },
    get edges() {
      return app.edges;
    },
    get filters() {
      return app.filters;
    },
    get selection() {
      return app.selection;
    },
    select,
    setYears(range) {
      app.filters.years = range;
      invalidate('filters');
    },
    frame(ids) {
      map?.fitNodes(800, ids);
    },
    playing(on) {
      app.story = on;
    },
    openDock() {
      showDock(m.manifest.id);
    },
    focus(ids) {
      if (!ids || !app.run) app.focus = null;
      else {
        const want = new Set(ids);
        const actors = new Set<string>();
        const edges = new Set<string>();
        for (const c of app.run.claims) {
          if (!want.has(c.id)) continue;
          edges.add(pairKey(c.a, c.b));
          actors.add(c.a);
          actors.add(c.b);
        }
        app.focus = { actors, edges };
      }
      invalidate('selection');
    },
    async get<T>(path: string, params: Record<string, string> = {}) {
      const u = new URL(`/api/modules/${m.manifest.id}/${path.replace(/^\/+/, '')}`, location.origin);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      if (STATIC) throw new Error(STATIC_MESSAGE);
      return answer<T>(await fetch(u, { headers: { 'x-geopolme-lang': lang } }));
    },
    async post<T>(path: string, body?: unknown) {
      const u = new URL(`/api/modules/${m.manifest.id}/${path.replace(/^\/+/, '')}`, location.origin);
      if (STATIC) throw new Error(STATIC_MESSAGE);
      return answer<T>(await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', 'x-geopolme-lang': lang }, body: JSON.stringify(body ?? {}) }));
    },
    emit(event, detail) {
      for (const fn of listeners.get(event) ?? []) fn(detail);
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
  };
}

export function setEnabled(id: string, on: boolean): void {
  const m = CATALOG.find((x) => x.manifest.id === id);
  if (!m) return;
  if (on && !active.has(id)) {
    if (m.manifest.apiVersion !== ADDON_API_VERSION) return;
    active.set(id, m.activate(context(m)));
    if (active.get(id)!.dock) dockTab = id;
  } else if (!on && active.has(id)) {
    active.get(id)!.deactivate?.();
    active.delete(id);
    app.focus = null;
    if (dockTab === id) dockTab = null;
  }
  localStorage.setItem(KEY, JSON.stringify([...active.keys()]));
  invalidate('addons');
}

export function actorSections(a: Actor): HTMLElement[] {
  return [...active.values()].map((x) => x.actorSection?.(a) ?? null).filter((x): x is HTMLElement => !!x);
}

// Panneau du bas : un onglet par module qui en veut un.
function renderDock(why: Set<Why>): void {
  const dock = byId('dock');
  const tabs = [...active.entries()].filter(([, x]) => x.dock);
  const show = tabs.length > 0 && !!app.run;
  const was = !dock.hidden;
  dock.hidden = !show;
  document.getElementById('app')!.classList.toggle('with-dock', show);
  map?.setBottomInset(show ? dock.getBoundingClientRect().height + 16 : 0);
  if (!show) return;
  if (!dockTab || !active.get(dockTab)?.dock) dockTab = tabs[0][0];
  const head = byId('dock-tabs');
  const body = byId('dock-body');
  const fresh = !was || why.has('addons') || head.dataset.tab !== dockTab;
  if (fresh) {
    clear(head);
    head.dataset.tab = dockTab;
    for (const [id, x] of tabs) {
      head.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === dockTab), text: x.dock!.title, onclick: () => ((dockTab = id), invalidate('addons')) }));
    }
    clear(body);
  }
  const all = new Set<Why>(fresh ? ['run', 'selection', 'panel', 'filters', 'server', 'addons'] : why);
  active.get(dockTab)!.dock!.render(body, all);
}

// Encarts sur la carte : un seul visible, celui du dernier module activé qui en a un.
function renderOverlay(why: Set<Why>): void {
  const el = byId('story');
  const top = [...active.entries()].filter(([, x]) => x.overlay).pop();
  el.hidden = !top || !app.run;
  if (el.hidden) {
    delete el.dataset.mod;
    return;
  }
  const fresh = el.dataset.mod !== top![0];
  if (fresh) {
    clear(el);
    el.dataset.mod = top![0];
  }
  top![1].overlay!.render(el, fresh ? new Set<Why>(['run', 'selection', 'panel', 'filters', 'server', 'addons']) : why);
}

export function initAddons(m: WorldMap): void {
  map = m;
  for (const id of enabledIds()) setEnabled(id, true);
  onRender((why) => {
    renderDock(why as Set<Why>);
    renderOverlay(why as Set<Why>);
  });
}

// Ouvre l'onglet d'un module (ex. : la bourse depuis la fiche d'un acteur).
export function showDock(id: string): void {
  if (!active.has(id)) setEnabled(id, true);
  dockTab = id;
  invalidate('addons');
}
