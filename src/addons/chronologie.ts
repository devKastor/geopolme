import { brushX, scaleLinear, select as d3select } from 'd3';
import { RELATIONS } from '../../shared/catalog';
import type { Claim } from '../../shared/types';
import { app, actorName } from '../app';
import { clear, h, s } from '../dom';
import { day } from '../format';
import { buildEdges } from '../model';
import type { AddonContext, AddonModule, Why } from './types';

// Frise chronologique : chaque lien daté devient un point sur l'axe du temps.
// On choisit une période en glissant sur la frise ; « Raconter » fait défiler les années et la carte se dessine au fil du temps.

interface Item {
  t: number; // année décimale
  claim: Claim;
  edge: string;
}

export function yearOf(date: string | null): number | null {
  const m = /^(-?\d{1,4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(date ?? '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) - 1 : 0;
  const d = m[3] ? Number(m[3]) - 1 : 0;
  return y + mo / 12 + d / 365;
}

const LEVEL_VAR: Record<string, string> = { officiel: 'var(--officiel)', presse: 'var(--presse)', reference: 'var(--reference)', mention: 'var(--mention)' };

function items(): { list: Item[]; undated: number } {
  if (!app.run) return { list: [], undated: 0 };
  const edges = buildEdges(app.run, { ...app.filters, years: null }, app.showPending, app.hidden);
  const list: Item[] = [];
  let undated = 0;
  for (const e of edges.values()) {
    for (const c of e.claims) {
      const t = yearOf(c.eventDate);
      if (t === null) undated++;
      else list.push({ t, claim: c, edge: e.key });
    }
  }
  list.sort((a, b) => a.t - b.t);
  return { list, undated };
}

function activate(ctx: AddonContext) {
  let timer: number | null = null;
  let lastKey = '';

  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    ctx.playing(false);
  };

  function play(min: number, max: number): void {
    stop();
    const span = Math.max(1, Math.ceil(max) - Math.floor(min));
    const step = span <= 12 ? 1 / 12 : span / 90; // environ 90 étapes, au mois près pour une période courte
    let hi = Math.floor(min) + step;
    ctx.playing(true);
    ctx.setYears([Math.floor(min), Math.floor(min) + 1]);
    timer = window.setInterval(() => {
      hi += step;
      if (hi >= max) {
        stop();
        ctx.setYears(null);
        return;
      }
      ctx.setYears([Math.floor(min), Math.ceil(hi)]);
    }, 160);
  }

  function render(el: HTMLElement, why: Set<Why>): void {
    if (!why.has('run') && !why.has('filters') && !why.has('selection') && !why.has('addons')) return;
    const { list, undated } = items();
    const key = `${app.run?.id}|${list.length}|${app.filters.years?.join('-')}|${app.selection?.id}|${el.clientWidth}`;
    if (key === lastKey) return;
    lastKey = key;
    clear(el);
    if (list.length < 2) {
      el.append(h('p', { class: 'muted small' }, list.length ? 'Un seul lien daté : pas encore de frise.' : 'Aucun lien daté pour le moment. La frise se remplit au fil de la recherche.'));
      return;
    }
    const min = Math.floor(list[0].t);
    const max = Math.ceil(list[list.length - 1].t + 0.001);
    const [lo, hi] = app.filters.years ?? [min, max];

    const W = Math.max(320, Math.round(el.clientWidth * 0.62));
    const H = 150;
    const x = scaleLinear().domain([min, max]).range([16, W - 16]);
    const svg = s('svg', { width: W, height: H, class: 'chrono', role: 'img', 'aria-label': `Frise de ${min} à ${max}, ${list.length} liens datés` });

    // Axe : années rondes.
    const axis = s('g', { class: 'axis', transform: `translate(0,${H - 22})` });
    axis.append(s('line', { x1: 16, x2: W - 16, y1: 0, y2: 0 }));
    for (const tick of x.ticks(Math.min(10, max - min))) {
      if (!Number.isInteger(tick)) continue;
      axis.append(s('line', { x1: x(tick), x2: x(tick), y1: 0, y2: 4 }), s('text', { x: x(tick), y: 16, 'text-anchor': 'middle' }, String(tick)));
    }
    svg.append(axis);

    // Points empilés par colonne de 9 px.
    const stack = new Map<number, number>();
    const dots = s('g', { class: 'dots' });
    for (const it of list) {
      const col = Math.round(x(it.t) / 9);
      const n = stack.get(col) ?? 0;
      stack.set(col, n + 1);
      const inRange = it.t >= lo && it.t < hi + 1;
      const sel = app.selection?.kind === 'edge' && app.selection.id === it.edge;
      const dot = s('circle', {
        cx: col * 9,
        cy: H - 34 - n * 9,
        r: sel ? 5 : 3.6,
        class: `dot${inRange ? '' : ' out'}${sel ? ' sel' : ''}`,
        style: `fill:${it.claim.status === 'proposee' ? 'var(--text-3)' : LEVEL_VAR[it.claim.level]}`,
      });
      dot.append(s('title', {}, `${day(it.claim.eventDate)} · ${actorName(it.claim.a)} ${RELATIONS[it.claim.relation].label} ${actorName(it.claim.b)}`));
      dot.addEventListener('click', () => ctx.select({ kind: 'edge', id: it.edge }));
      dots.append(dot);
    }
    svg.append(dots);

    // Glisser sur la frise choisit la période ; la carte suit.
    const brush = brushX()
      .extent([[16, 0], [W - 16, H - 22]])
      .on('end', (ev: { selection: [number, number] | null; sourceEvent?: unknown }) => {
        if (!ev.sourceEvent) return;
        if (!ev.selection) return ctx.setYears(null);
        const a = Math.floor(x.invert(ev.selection[0]));
        const b = Math.floor(x.invert(ev.selection[1]));
        ctx.setYears(a <= min && b >= max - 1 ? null : [a, Math.max(a, b)]);
      });
    const bg = s('g', { class: 'brush' });
    svg.insertBefore(bg, dots);
    d3select(bg).call(brush);
    if (app.filters.years) d3select(bg).call(brush.move, [x(lo), x(Math.min(hi + 1, max))]);

    // Liste des événements de la période, dans l'ordre.
    const shown = list.filter((it) => it.t >= lo && it.t < hi + 1);
    const ol = h('ol', { class: 'chrono-list' });
    for (const it of shown) {
      const sel = app.selection?.kind === 'edge' && app.selection.id === it.edge;
      ol.append(
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: sel ? 'sel' : '', onclick: () => ctx.select({ kind: 'edge', id: it.edge }) },
            h('span', { class: 'when' }, day(it.claim.eventDate)),
            h('span', { class: 'sw', style: { background: LEVEL_VAR[it.claim.level] } }),
            `${actorName(it.claim.a)} ${RELATIONS[it.claim.relation].label} ${actorName(it.claim.b)}`,
          ),
        ),
      );
    }

    const playing = timer !== null;
    el.append(
      h(
        'div',
        { class: 'chrono-wrap' },
        h(
          'div',
          {},
          h(
            'div',
            { class: 'row chrono-bar' },
            h('button', { type: 'button', class: 'btn small primary', text: playing ? 'Arrêter' : 'Raconter', onclick: () => (playing ? stop() : play(min, max)) }),
            h('span', { class: 'small' }, app.filters.years ? `${lo} – ${hi}` : `${min} – ${max - 1}`),
            app.filters.years && !playing ? h('button', { type: 'button', class: 'linklike small', text: 'Toute la période', onclick: () => ctx.setYears(null) }) : null,
            h('span', { class: 'spacer' }),
            h('span', { class: 'tiny' }, `${list.length} liens datés${undated ? ` · ${undated} sans date` : ''}`),
          ),
          svg,
        ),
        h('div', { class: 'chrono-side' }, h('div', { class: 'tiny', style: { marginBottom: '4px' } }, `${shown.length} dans la période`), ol),
      ),
    );
    ol.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }

  return { dock: { title: 'Chronologie', render }, deactivate: stop };
}

export const chronologie: AddonModule = {
  manifest: {
    id: 'chronologie',
    name: 'Chronologie',
    description: 'Une frise des liens datés sous la carte. Glissez pour choisir une période ; « Raconter » fait défiler les années et la carte se dessine au fil du temps.',
    author: 'GeopolMe',
    version: '1.0.0',
    apiVersion: 1,
    tags: ['histoire', 'enseignement'],
    network: [],
  },
  activate,
};
