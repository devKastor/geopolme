import type { RunState } from '../shared/types';
import type { ServerState } from './api';
import type { Target } from './map/map';
import { buildEdges, defaultFilters, type EdgeModel, type Filters } from './model';

export type Panel = 'details' | 'list' | 'markets' | 'history' | 'usage' | 'modules';
export type Mode = 'live' | 'replay' | 'static';

// L'état de la page. Les modules lisent ici et demandent un rendu par invalidate().
export const app = {
  server: null as ServerState | null,
  run: null as RunState | null,
  mode: null as Mode | null,
  filters: defaultFilters() as Filters,
  showPending: true,
  hidden: new Set<string>(), // sites masqués dans cette page
  selection: null as Target | null,
  panel: null as Panel | null,
  edges: new Map<string, EdgeModel>(),
  animate: true,
  story: false, // un module raconte la période : animer les liens qui apparaissent
  focus: null as { actors: Set<string>; edges: Set<string> } | null, // un module met en avant des liens (récit)
  speed: 1,
};

export type Why = 'run' | 'selection' | 'panel' | 'filters' | 'server' | 'addons';
type Renderer = (why: Set<Why>) => void;

const renderers: Renderer[] = [];
let pending = new Set<Why>();
let raf = 0;

export function onRender(fn: Renderer): void {
  renderers.push(fn);
}

export function invalidate(...why: Why[]): void {
  for (const w of why) pending.add(w);
  if (!raf) raf = requestAnimationFrame(flush);
}

function flush(): void {
  raf = 0;
  const why = pending;
  pending = new Set();
  if (why.has('run') || why.has('filters')) {
    app.edges = app.run ? buildEdges(app.run, app.filters, app.showPending, app.hidden) : new Map();
  }
  for (const r of renderers) {
    try {
      r(why);
    } catch (err) {
      console.error(err);
    }
  }
}

export function actorName(id: string): string {
  return app.run?.actors.find((a) => a.id === id)?.name ?? id;
}

export function select(t: Target | null): void {
  app.selection = t;
  if (t) app.panel = 'details';
  else if (app.panel === 'details') app.panel = null;
  invalidate('selection', 'panel');
}

export function openPanel(p: Panel | null): void {
  app.panel = app.panel === p ? null : p;
  if (app.panel !== 'details') app.selection = null;
  invalidate('panel', 'selection');
}
