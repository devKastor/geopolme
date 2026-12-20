import { easeCubicInOut, easeCubicOut, geoEqualEarth, geoGraticule10, geoPath, select, zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3';
import { LEVELS, type ActorType } from '../../shared/catalog';
import type { Actor } from '../../shared/types';
import { s } from '../dom';
import type { EdgeModel } from '../model';
import { fallbackAnchor, type Country } from './world';

export const W = 1600;
export const H = 800;
// Même seuil que la mise en page « téléphone » de styles.css.
export const COMPACT = '(max-width: 760px), (max-height: 520px)';

export type Target = { kind: 'actor' | 'edge' | 'country'; id: string };

export interface MapHandlers {
  select(t: Target | null): void;
  hover(t: Target | null, ev: MouseEvent | null): void;
}

export interface SyncOptions {
  focusId: string | null;
  animate: boolean;
  speed?: number; // 1 = normal, plus grand = plus vite
}

interface NodeView {
  actor: Actor;
  g: SVGGElement;
  label: SVGGElement;
  x: number;
  y: number;
  degree: number;
}

interface EdgeView {
  key: string;
  g: SVGGElement;
  halo: SVGPathElement;
  line: SVGPathElement;
  flow: SVGPathElement;
  hit: SVGPathElement;
  contest: SVGGElement | null;
  from: string; // le trait est dessiné depuis cet acteur
  to: string;
  model: EdgeModel;
  length: number;
  growing: boolean;
}

const PENDING_COLOR = '#8391a7';
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

// Formes des types d'acteurs (le type ne repose pas sur la couleur).
export function shapeFor(type: ActorType, r: number): SVGElement {
  switch (type) {
    case 'etat':
      return s('circle', { r: r + 1.5, class: 'ring' });
    case 'institution':
      return s('rect', { x: -r, y: -r, width: 2 * r, height: 2 * r, rx: 1.2, class: 'mark' });
    case 'organisation':
      return s('path', { d: `M0 ${-r * 1.3}L${r * 1.3} 0L0 ${r * 1.3}L${-r * 1.3} 0Z`, class: 'mark' });
    case 'personne':
      return s('path', { d: `M0 ${-r * 1.25}L${r * 1.15} ${r * 0.85}L${-r * 1.15} ${r * 0.85}Z`, class: 'mark' });
    default:
      return s('circle', { r, class: 'mark' });
  }
}

export class WorldMap {
  private readonly svg: SVGSVGElement;
  private readonly root: SVGGElement;
  private readonly layers: Record<'countries' | 'edges' | 'nodes' | 'labels' | 'fx', SVGGElement>;
  private readonly projection = geoEqualEarth();
  private readonly anchors = new Map<string, [number, number]>();
  private readonly countryEls = new Map<string, SVGPathElement>();
  private readonly nodes = new Map<string, NodeView>();
  private readonly edges = new Map<string, EdgeView>();
  private readonly slots = new Map<string, Map<string, number>>(); // pays -> acteur -> rang
  private readonly zoomer: ZoomBehavior<SVGSVGElement, unknown>;
  private k = 1;
  private userMoved = false;
  private fitTimer = 0;
  private lastFitCount = 0;
  private rightInset = 16;

  constructor(svg: SVGSVGElement, countries: Country[], private readonly on: MapHandlers) {
    this.svg = svg;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.projection.fitExtent([[12, 12], [W - 12, H - 12]], { type: 'Sphere' });
    const path = geoPath(this.projection);

    svg.append(
      s('defs', {},
        s('radialGradient', { id: 'ocean', cx: '50%', cy: '42%', r: '75%' },
          s('stop', { offset: '0%', 'stop-color': '#0f1a2e' }),
          s('stop', { offset: '100%', 'stop-color': '#0a111f' })),
        s('filter', { id: 'glow', x: '-50%', y: '-50%', width: '200%', height: '200%' },
          s('feGaussianBlur', { stdDeviation: '2.2' })),
        s('filter', { id: 'comet-glow', x: '-200%', y: '-200%', width: '500%', height: '500%' },
          s('feGaussianBlur', { stdDeviation: '1.6', result: 'b' }),
          s('feMerge', {}, s('feMergeNode', { in: 'b' }), s('feMergeNode', { in: 'SourceGraphic' })))),
    );
    this.root = s('g', { class: 'root' });
    svg.append(this.root);
    const sphere = s('path', { class: 'sphere', d: path({ type: 'Sphere' }) ?? '' });
    sphere.addEventListener('click', () => this.on.select(null));
    this.root.append(sphere, s('path', { class: 'graticule', d: path(geoGraticule10()) ?? '' }));

    this.layers = {
      countries: s('g', { class: 'countries' }),
      edges: s('g', { class: 'edges' }),
      nodes: s('g', { class: 'nodes' }),
      labels: s('g', { class: 'labels' }),
      fx: s('g', { class: 'fx' }),
    };
    this.root.append(this.layers.countries, this.layers.edges, this.layers.nodes, this.layers.labels, this.layers.fx);

    for (const c of countries) {
      const el = s('path', { class: 'country', d: path(c.feature) ?? '' });
      el.append(s('title', {}, c.name));
      if (c.iso) {
        const iso = c.iso;
        const p = this.projection(c.anchor);
        if (p) this.anchors.set(iso, p);
        this.countryEls.set(iso, el);
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.on.select({ kind: 'country', id: iso });
        });
      }
      this.layers.countries.append(el);
    }

    this.zoomer = zoom<SVGSVGElement, unknown>()
      .scaleExtent([matchMedia(COMPACT).matches ? 0.4 : 1, 14])
      // Dézoomé sous 1 (téléphone), la limite doit laisser le monde se ranger à côté des panneaux.
      .translateExtent(matchMedia(COMPACT).matches ? [[-W * 1.5, -H * 1.5], [W * 2.5, H * 2.5]] : [[-W * 0.25, -H * 0.25], [W * 1.25, H * 1.25]])
      .on('zoom', (ev: { transform: ZoomTransform; sourceEvent: Event | null }) => {
        if (ev.sourceEvent) this.userMoved = true;
        this.root.setAttribute('transform', ev.transform.toString());
        if (Math.abs(ev.transform.k - this.k) > 1e-3) {
          this.k = ev.transform.k;
          this.rescale();
        }
      });
    select(svg).call(this.zoomer).on('dblclick.zoom', null);
  }

  // ---------- Positions ----------

  private anchorOf(iso: string): [number, number] | null {
    const a = this.anchors.get(iso);
    if (a) return a;
    const f = fallbackAnchor(iso);
    const p = f ? this.projection(f) : null;
    if (p) this.anchors.set(iso, p);
    return p ?? null;
  }

  // L'État est au centre du pays. Un acteur dont on connaît le siège est à sa ville ;
  // les autres tournent autour du centre du pays en spirale. Plusieurs acteurs d'une même ville s'écartent aussi en spirale.
  private positionOf(a: Actor): [number, number] | null {
    const place = a.type === 'etat' ? null : a.info?.place;
    const atPlace = place ? this.projection([place.lon, place.lat]) : null;
    const base = atPlace ?? this.anchorOf(a.country);
    if (!base) return null;
    if (a.type === 'etat') return base;
    const key = atPlace ? `@${Math.round(atPlace[0] / 4)},${Math.round(atPlace[1] / 4)}` : a.country;
    let slots = this.slots.get(key);
    if (!slots) this.slots.set(key, (slots = new Map()));
    let i = slots.get(a.id);
    if (i === undefined) slots.set(a.id, (i = slots.size + 1));
    if (atPlace && i === 1) return atPlace;
    const angle = i * 2.39996 - Math.PI / 2;
    const r = (atPlace ? 2 : 7) + 5.5 * Math.sqrt(i);
    return [base[0] + r * Math.cos(angle), base[1] + r * Math.sin(angle)];
  }

  hasPosition(a: Actor): boolean {
    return this.anchorOf(a.country) !== null;
  }

  // ---------- Synchronisation ----------

  reset(): void {
    for (const e of this.edges.values()) e.g.remove();
    for (const n of this.nodes.values()) {
      n.g.remove();
      n.label.remove();
    }
    this.edges.clear();
    this.nodes.clear();
    this.slots.clear();
    this.layers.fx.replaceChildren();
    for (const el of this.countryEls.values()) el.classList.remove('active', 'selected');
    this.userMoved = false;
    this.lastFitCount = 0;
    this.highlight(null);
  }

  sync(actorList: Actor[], edgeModels: Map<string, EdgeModel>, opt: SyncOptions): void {
    const motion = opt.animate && !reduced.matches;
    const speed = opt.speed ?? 1;
    const actors = new Map(actorList.map((a) => [a.id, a]));

    // Acteurs visibles : ceux d'un lien visible, et l'acteur visé par la question.
    const wanted = new Set<string>();
    if (opt.focusId && actors.has(opt.focusId)) wanted.add(opt.focusId);
    const degree = new Map<string, number>();
    for (const e of edgeModels.values()) {
      if (!actors.has(e.a) || !actors.has(e.b)) continue;
      wanted.add(e.a);
      wanted.add(e.b);
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
      degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    }

    // Retraits.
    for (const [key, ev] of this.edges) if (!edgeModels.has(key)) this.removeEdge(ev, motion);
    for (const [id, nv] of this.nodes) if (!wanted.has(id)) this.removeNode(nv, motion);

    // Nouveaux traits : ils partent de l'acteur visé, ou d'un acteur déjà sur la carte.
    const before = new Set(this.nodes.keys());
    const arrivals = new Map<string, number>(); // acteur -> délai d'apparition
    let stagger = 0;
    const fresh: EdgeModel[] = [];
    for (const [key, m] of edgeModels) {
      const ev = this.edges.get(key);
      if (ev) this.updateEdge(ev, m, motion);
      else if (actors.has(m.a) && actors.has(m.b)) fresh.push(m);
    }
    // Ceux qui touchent l'acteur visé d'abord : la carte « rayonne » depuis lui.
    fresh.sort((x, y) => Number(y.a === opt.focusId || y.b === opt.focusId) - Number(x.a === opt.focusId || x.b === opt.focusId));

    for (const id of wanted) {
      if (this.nodes.has(id)) continue;
      const a = actors.get(id)!;
      const p = this.positionOf(a);
      if (!p) continue;
      this.addNode(a, p);
    }

    for (const m of fresh) {
      const A = this.nodes.get(m.a);
      const B = this.nodes.get(m.b);
      if (!A || !B) continue;
      const fromA = m.a === opt.focusId ? true : m.b === opt.focusId ? false : before.has(m.a) || !before.has(m.b);
      const from = fromA ? m.a : m.b;
      const to = fromA ? m.b : m.a;
      const delay = motion ? stagger : 0;
      const dur = this.addEdge(m, from, to, delay, motion, speed);
      if (motion) {
        stagger += 140 / speed;
        if (!before.has(from) && !arrivals.has(from)) arrivals.set(from, delay);
        const at = delay + dur;
        if (!before.has(to)) arrivals.set(to, Math.min(arrivals.get(to) ?? Infinity, at));
        else this.ripple(to, at);
      }
    }

    for (const [id, nv] of this.nodes) {
      nv.actor = actors.get(id) ?? nv.actor;
      nv.degree = degree.get(id) ?? 0;
      if (!before.has(id)) this.popNode(nv, motion ? (arrivals.get(id) ?? 0) : 0, motion);
      this.styleNode(nv, opt.focusId);
    }

    const active = new Set([...this.nodes.values()].map((n) => n.actor.country));
    for (const [iso, el] of this.countryEls) el.classList.toggle('active', active.has(iso));
    this.updateLabels();
    this.scheduleFit();
  }

  // ---------- Nœuds ----------

  private addNode(a: Actor, [x, y]: [number, number]): void {
    const g = s('g', { class: `node t-${a.type}`, tabindex: 0, role: 'button', 'aria-label': a.name });
    const pop = s('g', { class: 'pop' });
    pop.append(s('circle', { r: 11, class: 'glow' }), shapeFor(a.type, 4.2));
    g.append(pop);
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.on.select({ kind: 'actor', id: a.id });
    });
    g.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.on.select({ kind: 'actor', id: a.id });
      }
    });
    g.addEventListener('mouseenter', (ev) => this.on.hover({ kind: 'actor', id: a.id }, ev));
    g.addEventListener('mousemove', (ev) => this.on.hover({ kind: 'actor', id: a.id }, ev));
    g.addEventListener('mouseleave', () => this.on.hover(null, null));
    const label = s('g', { class: 'label-g' });
    // L'État au-dessus de son point, les autres acteurs à droite : moins de collisions.
    const text = a.type === 'etat' ? s('text', { class: 'label etat', y: -13, 'text-anchor': 'middle' }, a.name) : s('text', { class: 'label', x: 9, y: 4 }, a.name.length > 26 ? `${a.name.slice(0, 24).trimEnd()}…` : a.name);
    label.append(text);
    this.layers.nodes.append(g);
    this.layers.labels.append(label);
    const nv: NodeView = { actor: a, g, label, x, y, degree: 0 };
    this.nodes.set(a.id, nv);
    this.placeNode(nv);
  }

  private placeNode(nv: NodeView): void {
    const t = `translate(${nv.x},${nv.y}) scale(${1 / this.k})`;
    nv.g.setAttribute('transform', t);
    nv.label.setAttribute('transform', t);
  }

  private popNode(nv: NodeView, delay: number, motion: boolean): void {
    const pop = nv.g.firstElementChild as SVGGElement;
    if (!motion) return;
    pop.style.setProperty('--d', `${Math.round(delay)}ms`);
    pop.classList.add('popping');
    nv.label.style.setProperty('--d', `${Math.round(delay + 200)}ms`);
    nv.label.classList.add('popping');
  }

  private styleNode(nv: NodeView, focusId: string | null): void {
    const focus = nv.actor.id === focusId;
    nv.g.classList.toggle('focus', focus);
    nv.label.querySelector('text')?.classList.toggle('focus', focus);
    const has = nv.g.querySelector('.beacon');
    if (focus && !has) {
      const b = s('g', { class: 'beacon' }, s('circle', { r: 9 }), s('circle', { r: 9 }), s('circle', { r: 9 }));
      nv.g.insertBefore(b, nv.g.firstChild);
    } else if (!focus && has) has.remove();
  }

  private removeNode(nv: NodeView, motion: boolean): void {
    this.nodes.delete(nv.actor.id);
    if (!motion) {
      nv.g.remove();
      nv.label.remove();
      return;
    }
    for (const el of [nv.g, nv.label]) {
      select(el).transition().duration(450).style('opacity', 0).remove();
    }
  }

  // Les étiquettes : l'acteur visé, les plus reliés, puis tout le monde quand on zoome.
  private updateLabels(): void {
    const ranked = [...this.nodes.values()].sort((a, b) => b.degree - a.degree);
    const limit = this.k >= 3.5 ? Infinity : this.k >= 2 ? 24 : 12;
    ranked.forEach((nv, i) => {
      const show = nv.g.classList.contains('focus') || nv.actor.type === 'etat' || i < limit;
      nv.label.style.display = show ? '' : 'none';
    });
  }

  // ---------- Traits ----------

  private curve(from: NodeView, to: NodeView): string {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy) || 1;
    let nx = -dy / d;
    let ny = dx / d;
    if (ny > 0 || (ny === 0 && nx > 0)) {
      nx = -nx;
      ny = -ny;
    }
    const bow = Math.min(d * 0.22, 160);
    const cx = (from.x + to.x) / 2 + nx * bow;
    const cy = (from.y + to.y) / 2 + ny * bow;
    return `M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`;
  }

  private colorOf(m: EdgeModel): string {
    return m.level === 'pending' ? PENDING_COLOR : LEVELS[m.level].color;
  }

  private widthOf(m: EdgeModel): number {
    const base = m.level === 'pending' ? 1.3 : LEVELS[m.level].width;
    return base + Math.min(Math.max(m.independent - 1, 0), 3) * 0.45;
  }

  private dashOf(m: EdgeModel): string | null {
    const raw = m.level === 'pending' ? '2 5' : LEVELS[m.level].dash;
    return raw ? raw.split(' ').map((v) => (Number(v) / this.k).toFixed(2)).join(' ') : null;
  }

  private addEdge(m: EdgeModel, from: string, to: string, delay: number, motion: boolean, speed: number): number {
    const A = this.nodes.get(from)!;
    const B = this.nodes.get(to)!;
    const d = this.curve(A, B);
    const g = s('g', { class: 'edge', 'data-key': m.key });
    const halo = s('path', { class: 'halo', d, filter: 'url(#glow)' });
    const line = s('path', { class: 'line', d });
    const flow = s('path', { class: 'flow', d });
    const hit = s('path', { class: 'hit', d });
    g.append(halo, line, flow, hit);
    hit.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.on.select({ kind: 'edge', id: m.key });
    });
    hit.addEventListener('mouseenter', (ev) => this.on.hover({ kind: 'edge', id: m.key }, ev));
    hit.addEventListener('mousemove', (ev) => this.on.hover({ kind: 'edge', id: m.key }, ev));
    hit.addEventListener('mouseleave', () => this.on.hover(null, null));
    this.layers.edges.append(g);
    const ev: EdgeView = { key: m.key, g, halo, line, flow, hit, contest: null, from, to, model: m, length: line.getTotalLength(), growing: false };
    this.edges.set(m.key, ev);
    this.paint(ev, false);

    if (!motion) return 0;
    // Le trait s'étend depuis l'acteur de départ jusqu'à sa destination, une comète en tête.
    const L = ev.length;
    const dur = Math.max(900, Math.min(2300, 700 + L * 1.6)) / speed;
    ev.growing = true;
    flow.style.opacity = '0';
    for (const p of [line, halo]) {
      p.setAttribute('stroke-dasharray', `${L} ${L}`);
      p.setAttribute('stroke-dashoffset', String(L));
    }
    const comet = s('circle', { class: 'comet', r: (2.6 / this.k).toFixed(2), filter: 'url(#comet-glow)', opacity: 0 });
    comet.setAttribute('fill', this.colorOf(m));
    this.layers.fx.append(comet);
    const tr = select(g).transition().delay(delay).duration(dur).ease(easeCubicInOut);
    tr.tween('grow', () => (t: number) => {
      const off = L * (1 - t);
      line.setAttribute('stroke-dashoffset', String(off));
      halo.setAttribute('stroke-dashoffset', String(off));
      const p = line.getPointAtLength(L * t);
      comet.setAttribute('cx', String(p.x));
      comet.setAttribute('cy', String(p.y));
      comet.setAttribute('opacity', t < 0.04 ? String(t * 25) : t > 0.94 ? String((1 - t) * 16) : '1');
    });
    tr.on('end interrupt', () => {
      comet.remove();
      ev.growing = false;
      line.removeAttribute('stroke-dashoffset');
      halo.removeAttribute('stroke-dashoffset');
      halo.removeAttribute('stroke-dasharray');
      flow.style.opacity = '';
      this.paint(ev, false);
    });
    return dur;
  }

  private updateEdge(ev: EdgeView, m: EdgeModel, motion: boolean): void {
    const was = ev.model.level;
    ev.model = m;
    const settled = was === 'pending' && m.level !== 'pending';
    this.paint(ev, motion && settled);
    if (motion && settled && !ev.growing) {
      // Confirmé : un éclair passe dans le halo.
      select(ev.halo).interrupt().attr('stroke-opacity', 0.75).transition().duration(900).ease(easeCubicOut).attr('stroke-opacity', 0.15);
      this.ripple(ev.to, 0);
    }
  }

  private paint(ev: EdgeView, fade: boolean): void {
    const m = ev.model;
    const color = this.colorOf(m);
    const w = this.widthOf(m) / this.k;
    const set = (p: SVGPathElement, attrs: Record<string, string | number>) => {
      if (fade) select(p).transition().duration(700).attr('stroke', String(attrs.stroke));
      for (const [k, v] of Object.entries(attrs)) if (!(fade && k === 'stroke')) p.setAttribute(k, String(v));
    };
    set(ev.line, { stroke: color, 'stroke-width': w, 'stroke-opacity': m.level === 'pending' ? 0.7 : 0.95 });
    set(ev.halo, { stroke: color, 'stroke-width': w * 3.2 });
    ev.hit.setAttribute('stroke-width', String(14 / this.k));
    if (!ev.growing) {
      const dash = this.dashOf(m);
      if (dash) ev.line.setAttribute('stroke-dasharray', dash);
      else ev.line.removeAttribute('stroke-dasharray');
    }
    ev.g.classList.toggle('pending', m.level === 'pending');

    // Sens du lien : de petits tirets coulent vers la destination.
    const directed = m.direction !== null && m.level !== 'pending' && m.level !== 'mention';
    ev.flow.style.display = directed ? '' : 'none';
    if (directed) {
      const period = 14 / this.k;
      ev.flow.setAttribute('stroke', '#ffffff');
      ev.flow.setAttribute('stroke-width', String(Math.max(w * 0.6, 0.9 / this.k)));
      ev.flow.setAttribute('stroke-dasharray', `${(1.6 / this.k).toFixed(2)} ${(period - 1.6 / this.k).toFixed(2)}`);
      ev.flow.style.setProperty('--flow-end', `${(-period * 2).toFixed(2)}px`);
      const forward = (m.direction === 'ab') === (ev.from === m.a);
      ev.g.classList.toggle('rev', !forward);
    }

    // Marque « contesté » au milieu du trait.
    if (m.contested && !ev.contest) {
      const p = ev.line.getPointAtLength(ev.length / 2);
      ev.contest = s('g', { class: 'contest', 'aria-hidden': 'true' }, s('circle', { r: 5 }), s('text', {}, '!'));
      ev.contest.dataset.x = String(p.x);
      ev.contest.dataset.y = String(p.y);
      ev.g.append(ev.contest);
    } else if (!m.contested && ev.contest) {
      ev.contest.remove();
      ev.contest = null;
    }
    if (ev.contest) ev.contest.setAttribute('transform', `translate(${ev.contest.dataset.x},${ev.contest.dataset.y}) scale(${1 / this.k})`);
  }

  private removeEdge(ev: EdgeView, motion: boolean): void {
    this.edges.delete(ev.key);
    if (!motion) {
      ev.g.remove();
      return;
    }
    // Rejeté ou filtré : le trait se dissout.
    select(ev.g).interrupt().transition().duration(650).style('opacity', 0).remove();
  }

  private ripple(actorId: string, delay: number): void {
    if (reduced.matches) return;
    const nv = this.nodes.get(actorId);
    if (!nv) return;
    const c = s('circle', { cx: nv.x, cy: nv.y, r: 3 / this.k, class: 'ripple', opacity: 0 });
    this.layers.fx.append(c);
    select(c)
      .transition()
      .delay(delay)
      .duration(0)
      .attr('opacity', 0.8)
      .transition()
      .duration(900)
      .ease(easeCubicOut)
      .attr('r', 22 / this.k)
      .attr('opacity', 0)
      .remove();
  }

  // ---------- Zoom ----------

  private rescale(): void {
    for (const nv of this.nodes.values()) this.placeNode(nv);
    for (const ev of this.edges.values()) this.paint(ev, false);
    this.updateLabels();
  }

  private bottomInset = 0;
  // Hauteur occupée en bas par le panneau des modules.
  setBottomInset(px: number): void {
    this.bottomInset = px;
  }

  setRightInset(px: number): void {
    this.rightInset = px;
  }

  // La zone visible, en unités de la carte, sans les panneaux.
  private freeArea(): { x0: number; y0: number; x1: number; y1: number } {
    const r = this.svg.getBoundingClientRect();
    const sc = Math.min(r.width / W, r.height / H);
    const ox = (r.width - W * sc) / 2;
    const oy = (r.height - H * sc) / 2;
    if (matchMedia(COMPACT).matches) {
      // Téléphone : l'espace libre est entre la barre d'outils et les panneaux du bas, mesurés pour de vrai.
      const top = (document.getElementById('toolbar')?.getBoundingClientRect().bottom ?? 48) + 8;
      let bottom = r.height - 8;
      let right = r.width - 8;
      for (const id of ['left', 'dock']) {
        const e = document.getElementById(id);
        if (!e || e.hidden) continue;
        const b = e.getBoundingClientRect();
        // Un panneau étroit collé à droite (téléphone à l'horizontale) réduit la largeur ; sinon, la hauteur.
        if (b.width < r.width * 0.6 && b.left >= r.width * 0.4) right = Math.min(right, b.left - 8);
        else bottom = Math.min(bottom, b.top - 8);
      }
      return { x0: (8 - ox) / sc, y0: (top - oy) / sc, x1: (Math.max(right, 120) - ox) / sc, y1: (Math.max(bottom, top + 80) - oy) / sc };
    }
    const wide = r.width > 980;
    const left = wide ? 404 : 16;
    const top = wide ? 70 : r.height * 0.48;
    const right = r.width - (wide ? this.rightInset : 16);
    const bottom = r.height - (wide ? 96 : 120) - this.bottomInset;
    return { x0: (left - ox) / sc, y0: (top - oy) / sc, x1: (right - ox) / sc, y1: (bottom - oy) / sc };
  }

  private fitBox(x0: number, y0: number, x1: number, y1: number, ms: number, maxK = 5): void {
    const f = this.freeArea();
    const bw = Math.max(x1 - x0, 60);
    const bh = Math.max(y1 - y0, 40);
    // Sur téléphone, on peut dézoomer sous 1 pour que tout tienne à côté des panneaux.
    const k = Math.max(matchMedia(COMPACT).matches ? 0.4 : 1, Math.min(maxK, Math.min((f.x1 - f.x0) / bw, (f.y1 - f.y0) / bh)));
    const tx = (f.x0 + f.x1) / 2 - k * ((x0 + x1) / 2);
    const ty = (f.y0 + f.y1) / 2 - k * ((y0 + y1) / 2);
    const t = zoomIdentity.translate(tx, ty).scale(k);
    const sel = select(this.svg);
    if (ms > 0 && !reduced.matches) sel.transition().duration(ms).ease(easeCubicInOut).call(this.zoomer.transform, t);
    else sel.call(this.zoomer.transform, t);
  }

  // Le monde entier occupe tout l'écran, sous les panneaux translucides : c'est la carte, pas une vignette.
  // Seul le cadrage sur des liens (fitNodes) évite les panneaux.
  fitWorld(ms = 0): void {
    // Téléphone : le monde se centre dans la bande visible, entre la barre d'outils et le tiroir.
    if (matchMedia(COMPACT).matches) return this.fitBox(0, 60, W, H - 60, ms, 1);
    const sel = select(this.svg);
    if (ms > 0 && !reduced.matches) sel.transition().duration(ms).ease(easeCubicInOut).call(this.zoomer.transform, zoomIdentity);
    else sel.call(this.zoomer.transform, zoomIdentity);
  }

  fitNodes(ms = 900, ids?: Iterable<string>): void {
    const list = ids ? [...ids].map((id) => this.nodes.get(id)).filter((n): n is NodeView => !!n) : [...this.nodes.values()];
    if (list.length === 0) return this.fitWorld(ms);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of list) {
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y);
    }
    // Marge en pixels d'écran, convertie en unités de carte : les étiquettes sont à droite des points.
    const f = this.freeArea();
    const sc = Math.max(matchMedia(COMPACT).matches ? 0.4 : 1, Math.min(5, Math.min((f.x1 - f.x0) / Math.max(x1 - x0, 60), (f.y1 - f.y0) / Math.max(y1 - y0, 40))));
    const longest = Math.max(...list.map((n) => (n.actor.type === 'etat' ? 0 : Math.min(n.actor.name.length, 25))));
    const right = Math.min(220, 20 + longest * 6.5) / sc;
    this.fitBox(x0 - 40 / sc, y0 - 50 / sc, x1 + right, y1 + 30 / sc, ms);
  }

  // Cadrage automatique tant que la personne n'a pas bougé la carte elle-même.
  private scheduleFit(): void {
    if (this.userMoved) return;
    const n = this.nodes.size;
    if (n === this.lastFitCount) return;
    clearTimeout(this.fitTimer);
    this.fitTimer = window.setTimeout(() => {
      this.lastFitCount = this.nodes.size;
      if (!this.userMoved) this.fitNodes(1100);
    }, 700);
  }

  zoomBy(f: number): void {
    select(this.svg).transition().duration(300).call(this.zoomer.scaleBy, f);
  }

  // ---------- Mise en évidence ----------

  highlight(t: Target | null, related?: { actors: Set<string>; edges: Set<string> }): void {
    const on = !!t && !!related;
    for (const k of ['edges', 'nodes', 'labels'] as const) this.layers[k].classList.toggle('focus', on);
    for (const [key, ev] of this.edges) ev.g.classList.toggle('hl', on && related!.edges.has(key));
    for (const [id, nv] of this.nodes) {
      const hl = on && related!.actors.has(id);
      nv.g.classList.toggle('hl', hl);
      nv.label.classList.toggle('hl', hl);
      if (hl) nv.label.style.display = '';
    }
    if (!on) this.updateLabels();
    for (const [iso, el] of this.countryEls) el.classList.toggle('selected', t?.kind === 'country' && t.id === iso);
  }

  positionOnScreen(actorId: string): { x: number; y: number } | null {
    const nv = this.nodes.get(actorId);
    if (!nv) return null;
    const ctm = nv.g.getScreenCTM();
    return ctm ? { x: ctm.e, y: ctm.f } : null;
  }
}
