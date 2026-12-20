import { isEnabled } from '../addons/host';
import { ACTOR_TYPE_IDS, ACTOR_TYPES, LEVEL_IDS, LEVELS } from '../../shared/catalog';
import { app, invalidate, onRender } from '../app';
import { byId, clear, h, s } from '../dom';
import { shapeFor } from '../map/map';
import { claimYear } from '../model';

export function initLegend(): void {
  onRender((why) => {
    if (why.has('run') || why.has('filters') || why.has('addons')) {
      renderLegend();
      renderTimeline();
    }
  });
  renderLegend();
}

function lineSwatch(color: string, dash: string | null): SVGSVGElement {
  const svg = s('svg', { viewBox: '0 0 26 8', 'aria-hidden': 'true' });
  const l = s('line', { x1: 1, y1: 4, x2: 25, y2: 4, stroke: color, 'stroke-width': 2.4, 'stroke-linecap': 'round' });
  if (dash) l.setAttribute('stroke-dasharray', dash);
  svg.append(l);
  return svg;
}

function toggle(label: string, pressed: boolean, icon: SVGElement, count: number | null, onClick: () => void, title?: string): HTMLElement {
  return h('button', { type: 'button', class: 'legend-item', 'aria-pressed': String(pressed), title, onclick: onClick }, icon, label, count !== null ? h('span', { class: 'tiny' }, String(count)) : null);
}

function renderLegend(): void {
  const root = byId('legend');
  clear(root);
  const counts: Record<string, number> = {};
  let pending = 0;
  for (const e of app.edges.values()) {
    if (e.level === 'pending') pending++;
    else counts[e.level] = (counts[e.level] ?? 0) + 1;
  }
  const levels = h('div', { class: 'legend-row', role: 'group', 'aria-label': 'Niveaux de source' });
  for (const id of LEVEL_IDS) {
    const L = LEVELS[id];
    levels.append(
      toggle(L.label, app.filters.levels.has(id), lineSwatch(L.color, L.dash), app.run ? counts[id] ?? 0 : null, () => {
        if (app.filters.levels.has(id)) app.filters.levels.delete(id);
        else app.filters.levels.add(id);
        invalidate('filters');
      }, L.help),
    );
  }
  levels.append(h('span', { class: 'legend-sep', 'aria-hidden': 'true' }));
  levels.append(
    toggle('En vérification', app.showPending, lineSwatch('#8391a7', '2 4'), app.run ? pending : null, () => {
      app.showPending = !app.showPending;
      invalidate('filters');
    }, 'Liens proposés par un chercheur, pas encore relus'),
  );

  const types = h('div', { class: 'legend-row', role: 'group', 'aria-label': 'Types d’acteurs' });
  for (const id of ACTOR_TYPE_IDS) {
    const icon = s('svg', { viewBox: '-7 -7 14 14', width: 12, height: 12, class: 'shape-icon', 'aria-hidden': 'true' });
    icon.append(shapeFor(id, 4));
    types.append(
      toggle(ACTOR_TYPES[id], app.filters.types.has(id), icon, null, () => {
        if (app.filters.types.has(id)) app.filters.types.delete(id);
        else app.filters.types.add(id);
        invalidate('filters');
      }),
    );
  }
  root.append(levels, types);
}

// Période : un histogramme des années citées et deux curseurs.
function renderTimeline(): void {
  const root = byId('timeline');
  // La frise du module Chronologie remplace ce petit curseur.
  if (isEnabled('chronologie')) {
    root.hidden = true;
    return;
  }
  const r = app.run;
  const sources = new Map((r?.sources ?? []).map((x) => [x.id, x]));
  const years: number[] = [];
  for (const c of r?.claims ?? []) {
    if (c.status === 'rejetee') continue;
    const y = claimYear(c, sources);
    if (y !== null && y > 1800 && y <= new Date().getFullYear() + 1) years.push(y);
  }
  if (years.length < 3 || Math.min(...years) === Math.max(...years)) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const min = Math.min(...years);
  const max = Math.max(...years);
  const [lo, hi] = app.filters.years ?? [min, max];
  // Pendant qu'on glisse un curseur, on ne reconstruit pas le panneau : on grise seulement les barres.
  if (root.contains(document.activeElement) && root.querySelector('.hist')) {
    root.querySelectorAll<HTMLElement>('.hist span').forEach((el, i) => el.classList.toggle('out', min + i < lo || min + i > hi));
    return;
  }
  clear(root);
  const bins = new Map<number, number>();
  for (const y of years) bins.set(y, (bins.get(y) ?? 0) + 1);
  const peak = Math.max(...bins.values());
  const hist = h('div', { class: 'hist', 'aria-hidden': 'true' });
  for (let y = min; y <= max; y++) {
    const n = bins.get(y) ?? 0;
    hist.append(h('span', { class: y < lo || y > hi ? 'out' : '', style: { height: `${Math.max(6, (n / peak) * 100)}%` }, title: `${y} : ${n}` }));
  }
  const a = h('input', { type: 'range', min, max, value: lo, 'aria-label': 'Année de début' });
  const b = h('input', { type: 'range', min, max, value: hi, 'aria-label': 'Année de fin' });
  const label = h('span', { class: 'small' }, `${lo} – ${hi}`);
  const update = () => {
    let x = Number(a.value);
    let y = Number(b.value);
    if (x > y) [x, y] = [y, x];
    app.filters.years = x === min && y === max ? null : [x, y];
    label.textContent = `${x} – ${y}`;
    invalidate('filters');
  };
  a.addEventListener('input', update);
  b.addEventListener('input', update);
  root.append(
    h('div', { class: 'row' }, h('b', { class: 'small' }, 'Période'), h('span', { class: 'spacer' }), label, app.filters.years ? h('button', { type: 'button', class: 'linklike small', text: 'Tout', onclick: () => ((app.filters.years = null), invalidate('filters')) }) : null),
    hist,
    h('div', { class: 'range' }, a, b),
    h('div', { class: 'tiny' }, 'Liens sans date toujours affichés.'),
  );
}
