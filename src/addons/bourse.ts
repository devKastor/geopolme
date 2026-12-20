import { line, scaleLinear, scaleTime } from 'd3';
import { RELATIONS } from '../../shared/catalog';
import type { Actor } from '../../shared/types';
import { actorName, app } from '../app';
import { clear, h, s } from '../dom';
import { day } from '../format';
import { yearOf } from './chronologie';
import type { AddonContext, AddonModule, Why } from './types';

// Bourse : les cours des sociétés de la recherche et des matières premières, en parallèle des liens.
// Les courbes partent toutes de 100 au début de la période, pour comparer des prix en monnaies différentes.

interface Ticker {
  exchange: string;
  symbol: string;
  yahoo: string | null;
}
interface Series {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  points: [number, number][];
}
type Range = '1y' | '5y' | '10y' | 'max';

export const COMMODITIES: { symbol: string; label: string }[] = [
  { symbol: 'BZ=F', label: 'Pétrole Brent' },
  { symbol: 'CL=F', label: 'Pétrole WTI' },
  { symbol: 'NG=F', label: 'Gaz naturel' },
  { symbol: 'GC=F', label: 'Or' },
  { symbol: 'ZW=F', label: 'Blé' },
  { symbol: 'HG=F', label: 'Cuivre' },
  { symbol: '^GSPC', label: 'S&P 500' },
];

// Couleurs de série, dans un ordre fixe (palette validée pour fond sombre). Au-delà de 8, on n'en ajoute pas.
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const MAX_SERIES = COLORS.length;

const SUFFIX_COUNTRY: Record<string, string> = {
  '': 'US', '.AS': 'NL', '.PA': 'FR', '.BR': 'BE', '.MI': 'IT', '.T': 'JP', '.DE': 'DE', '.HK': 'HK', '.KS': 'KR', '.TW': 'TW', '.TWO': 'TW',
  '.SS': 'CN', '.SZ': 'CN', '.L': 'GB', '.SW': 'CH', '.TO': 'CA', '.AX': 'AU', '.NS': 'IN', '.BO': 'IN', '.SA': 'BR', '.ME': 'RU', '.SR': 'SA',
};

// La cotation du pays du siège d'abord, sinon celle des États-Unis, sinon la première.
export function bestTicker(list: Ticker[], country: string): Ticker | null {
  const ok = list.filter((t) => t.yahoo);
  const suffix = (t: Ticker) => /(\.[A-Z]+)$/.exec(t.yahoo!)?.[1] ?? '';
  return ok.find((t) => SUFFIX_COUNTRY[suffix(t)] === country) ?? ok.find((t) => suffix(t) === '') ?? ok[0] ?? null;
}

function pct(a: number, b: number): string {
  const v = ((b - a) / a) * 100;
  return `${v >= 0 ? '+' : ''}${v.toLocaleString('fr-CA', { maximumFractionDigits: 1 })} %`;
}

function price(v: number, currency: string): string {
  return `${v.toLocaleString('fr-CA', { maximumFractionDigits: v < 10 ? 2 : 1 })} ${currency}`;
}

function activate(ctx: AddonContext) {
  const tickers = new Map<string, Ticker | null>(); // qid → meilleure cotation
  const data = new Map<string, Series | Error | Promise<void>>(); // symbole|période → série
  const chosen = new Map<string, { label: string; actorId?: string }>(); // symbole → légende
  let range: Range = '5y';
  let el: HTMLElement | null = null;
  let runId: string | null = null;

  let batch: Promise<void> | null = null;

  // Toutes les sociétés inconnues de la recherche partent dans un seul appel.
  function fetchTickers(): void {
    if (batch || !ctx.run) return;
    const todo = ctx.run.actors.filter((a) => a.type === 'entreprise' && a.info?.qid && !tickers.has(a.info.qid));
    if (!todo.length) return;
    batch = ctx
      .get<Record<string, Ticker[]>>('titres', { qids: todo.map((a) => a.info!.qid).join('|') })
      .then((res) => {
        for (const a of todo) tickers.set(a.info!.qid, bestTicker(res[a.info!.qid] ?? [], a.country));
      })
      .catch(() => {
        for (const a of todo) tickers.set(a.info!.qid, null);
      })
      .finally(() => {
        batch = null;
        draw();
      });
  }

  function tickerOf(a: Actor): Ticker | null | undefined {
    const qid = a.info?.qid;
    if (!qid || a.type !== 'entreprise') return null;
    if (tickers.has(qid)) return tickers.get(qid) as Ticker | null;
    fetchTickers();
    return undefined;
  }

  function load(symbol: string, r: Range): Series | Error | null {
    const key = `${symbol}|${r}`;
    const v = data.get(key);
    if (v instanceof Promise) return null;
    if (v) return v;
    data.set(
      key,
      ctx
        .get<Series>('cours', { symbole: symbol, periode: r })
        .then((sr) => void data.set(key, sr))
        .catch((err: unknown) => void data.set(key, err instanceof Error ? err : new Error(String(err))))
        .then(() => draw()),
    );
    return null;
  }

  function toggle(symbol: string, label: string, actorId?: string): void {
    if (chosen.has(symbol)) chosen.delete(symbol);
    else if (chosen.size < MAX_SERIES) chosen.set(symbol, { label, actorId });
    draw();
  }

  function chart(width: number): SVGSVGElement | HTMLElement {
    const list = [...chosen.entries()].map(([sym, meta], i) => ({ sym, meta, color: COLORS[i], s: load(sym, range) }));
    const ready = list.filter((x): x is typeof x & { s: Series } => !!x.s && !(x.s instanceof Error) && x.s.points.length > 1);
    if (!list.length) return h('p', { class: 'muted small' }, 'Choisissez une société ou une matière première.');
    if (!ready.length) return h('p', { class: 'muted small' }, list.some((x) => x.s === null) ? 'Chargement des cours…' : 'Aucun cours disponible.');
    const W = width;
    const H = 132;
    const pad = { l: 40, r: 120, t: 8, b: 20 };
    const t0 = Math.max(...ready.map((x) => x.s.points[0][0]));
    const t1 = Math.max(...ready.map((x) => x.s.points[x.s.points.length - 1][0]));
    const norm = ready.map((x) => {
      const pts = x.s.points.filter(([t]) => t >= t0);
      const base = pts[0]?.[1] ?? 1;
      return { ...x, pts, idx: pts.map(([t, v]) => [t, (v / base) * 100] as [number, number]) };
    });
    const vals = norm.flatMap((n) => n.idx.map(([, v]) => v));
    const x = scaleTime().domain([t0, t1]).range([pad.l, W - pad.r]);
    const y = scaleLinear().domain([Math.min(...vals, 100), Math.max(...vals, 100)]).nice().range([H - pad.b, pad.t]);
    const svg = s('svg', { width: W, height: H, class: 'bourse-chart', role: 'img', 'aria-label': 'Cours en base 100 au début de la période' });
    const grid = s('g', { class: 'axis' });
    for (const v of y.ticks(4)) grid.append(s('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: v === 100 ? 'base' : 'grid' }), s('text', { x: pad.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, String(v)));
    for (const tick of x.ticks(6)) grid.append(s('text', { x: x(tick), y: H - 5, 'text-anchor': 'middle' }, String(tick.getFullYear())));
    svg.append(grid);

    // Liens datés de la recherche, en repères sous les courbes.
    const marks = s('g', { class: 'marks' });
    for (const e of ctx.edges.values()) {
      for (const c of e.claims) {
        const yr = yearOf(c.eventDate);
        if (yr === null) continue;
        const t = new Date(Math.floor(yr), Math.round((yr % 1) * 12), 1).getTime();
        if (t < t0 || t > t1) continue;
        const m = s('line', { x1: x(t), x2: x(t), y1: H - pad.b - 8, y2: H - pad.b, class: `mark lvl-${c.level}` });
        m.append(s('title', {}, `${day(c.eventDate)} · ${actorName(c.a)} ${RELATIONS[c.relation].label} ${actorName(c.b)}`));
        m.addEventListener('click', () => ctx.select({ kind: 'edge', id: e.key }));
        marks.append(m);
      }
    }
    svg.append(marks);

    const path = line<[number, number]>()
      .x(([t]) => x(t))
      .y(([, v]) => y(v));
    for (const n of norm) svg.append(s('path', { d: path(n.idx) ?? '', stroke: n.color, class: 'serie' }));
    // Étiquettes au bout des courbes (4 au plus), écartées d'au moins 12 px pour ne pas se chevaucher.
    if (norm.length <= 4) {
      const ends = norm.map((n) => ({ n, v: n.idx[n.idx.length - 1][1], y: y(n.idx[n.idx.length - 1][1]) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 12);
      const over = ends.length ? ends[ends.length - 1].y - (H - pad.b) : 0;
      for (const e of ends) svg.append(s('text', { x: W - pad.r + 6, y: e.y - Math.max(0, over) + 4, class: 'end-label' }, `${e.n.meta.label} ${pct(100, e.v)}`));
    }

    // Survol : la date et chaque cours, en prix réel et en base 100.
    const cross = s('line', { y1: pad.t, y2: H - pad.b, class: 'cross', visibility: 'hidden' });
    svg.append(cross);
    const tip = h('div', { class: 'bourse-tip', hidden: true });
    const hit = s('rect', { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H, fill: 'transparent' });
    hit.addEventListener('mousemove', (ev) => {
      const t = x.invert(ev.offsetX).getTime();
      cross.setAttribute('x1', String(x(t)));
      cross.setAttribute('x2', String(x(t)));
      cross.setAttribute('visibility', 'visible');
      clear(tip);
      tip.append(h('b', {}, new Date(t).toLocaleDateString('fr-CA', { year: 'numeric', month: 'short', day: 'numeric' })));
      for (const n of norm) {
        const i = Math.max(0, n.pts.findIndex(([pt]) => pt >= t));
        const [, v] = n.pts[i] ?? n.pts[n.pts.length - 1];
        tip.append(h('div', {}, h('span', { class: 'sw', style: { background: n.color } }), `${n.meta.label} : ${price(v, n.s.currency)} (${Math.round(n.idx[i]?.[1] ?? 100)})`));
      }
      tip.hidden = false;
      tip.style.left = `${Math.min(ev.offsetX + 14, W - 220)}px`;
    });
    hit.addEventListener('mouseleave', () => {
      cross.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    });
    svg.append(hit);
    return h('div', { class: 'bourse-plot' }, svg, tip);
  }

  function draw(): void {
    if (!el || !el.isConnected) return;
    const run = ctx.run;
    clear(el);
    if (!run) return;
    // Sociétés cotées de la recherche (le point de départ d'abord).
    const companies = run.actors.filter((a) => a.type === 'entreprise' && a.info?.qid).sort((a, b) => Number(!!b.focus) - Number(!!a.focus));
    const listed = companies.map((a) => ({ a, t: tickerOf(a) }));
    const pending = listed.filter((x) => x.t === undefined).length;
    // Au premier passage, la société visée par la recherche est suivie d'office.
    for (const { a, t } of listed) if (a.focus && t?.yahoo && chosen.size === 0) chosen.set(t.yahoo, { label: a.name, actorId: a.id });

    const chip = (sym: string, label: string, actorId?: string, sub?: string) => {
      const on = chosen.has(sym);
      const i = [...chosen.keys()].indexOf(sym);
      return h(
        'button',
        { type: 'button', class: 'chip', 'aria-pressed': String(on), disabled: !on && chosen.size >= MAX_SERIES, onclick: () => toggle(sym, label, actorId), title: sub ?? sym },
        on ? h('span', { class: 'sw', style: { background: COLORS[i] } }) : null,
        label,
      );
    };
    const rangeBtn = (r: Range, label: string) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(range === r), text: label, onclick: () => ((range = r), draw()) });

    const width = Math.max(360, Math.round(el.clientWidth * 0.64));
    el.append(
      h(
        'div',
        { class: 'bourse-wrap' },
        h('div', {}, h('div', { class: 'row chips', style: { marginBottom: '6px' } }, rangeBtn('1y', '1 an'), rangeBtn('5y', '5 ans'), rangeBtn('10y', '10 ans'), rangeBtn('max', 'Tout')), chart(width)),
        h(
          'div',
          { class: 'bourse-side' },
          h('div', { class: 'tiny' }, 'Sociétés de la recherche', pending ? ` · ${pending} en cours…` : ''),
          h('div', { class: 'chips' }, ...listed.filter((x) => x.t?.yahoo).map(({ a, t }) => chip(t!.yahoo!, a.name, a.id, `${t!.symbol} · ${t!.exchange}`))),
          listed.length && !pending && !listed.some((x) => x.t?.yahoo) ? h('p', { class: 'tiny' }, 'Aucune société cotée trouvée.') : null,
          h('div', { class: 'tiny', style: { marginTop: '8px' } }, 'Matières premières et indices'),
          h('div', { class: 'chips' }, ...COMMODITIES.map((c) => chip(c.symbol, c.label))),
          h('p', { class: 'tiny muted', style: { marginTop: '8px' } }, 'Cours de Yahoo Finance (service non officiel), à titre indicatif. Base 100 au début de la période.'),
        ),
      ),
    );
  }

  function render(target: HTMLElement, why: Set<Why>): void {
    el = target;
    if (ctx.run?.id !== runId) {
      runId = ctx.run?.id ?? null;
      chosen.clear();
    }
    if (why.has('run') || why.has('addons') || why.has('filters') || !el.firstChild) draw();
  }

  // Fiche d'un acteur : sa cotation et l'évolution sur un an.
  function actorSection(a: Actor): HTMLElement | null {
    if (a.type !== 'entreprise' || !a.info?.qid) return null;
    const box = h('section', { class: 'fiche bourse-fiche' }, h('div', { class: 'kicker' }, 'En bourse'));
    const fill = () => {
      const t = tickerOf(a);
      clear(box);
      box.append(h('div', { class: 'kicker' }, 'En bourse'));
      if (t === undefined) return void box.append(h('p', { class: 'tiny' }, 'Recherche de la cotation…'));
      if (!t?.yahoo) return void box.append(h('p', { class: 'tiny' }, 'Pas de cotation connue (société non cotée ou absente de Wikidata).'));
      const sr = load(t.yahoo, '1y');
      if (sr === null) return void box.append(h('p', { class: 'tiny' }, `${t.symbol} · ${t.exchange} · chargement…`));
      if (sr instanceof Error) return void box.append(h('p', { class: 'tiny' }, `${t.symbol} · ${t.exchange} · ${sr.message}`));
      const pts = sr.points;
      const first = pts[0][1];
      const last = pts[pts.length - 1][1];
      const xs = scaleLinear().domain([pts[0][0], pts[pts.length - 1][0]]).range([0, 120]);
      const ys = scaleLinear().domain([Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))]).range([28, 2]);
      const spark = s('svg', { width: 120, height: 30, class: 'spark', 'aria-hidden': 'true' }, s('path', { d: line<[number, number]>().x(([t]) => xs(t)).y(([, v]) => ys(v))(pts) ?? '' }));
      box.append(
        h('div', { class: 'row' }, h('b', {}, price(last, sr.currency)), h('span', { class: last >= first ? 'up' : 'down' }, `${pct(first, last)} sur un an`), h('span', { class: 'spacer' }), spark),
        h('div', { class: 'tiny' }, `${t.symbol} · ${sr.exchange || t.exchange}`),
        h('button', {
          type: 'button',
          class: 'btn small',
          style: { marginTop: '8px' },
          text: chosen.has(t.yahoo) ? 'Voir dans le panneau Bourse' : 'Suivre dans le panneau Bourse',
          onclick: () => {
            if (!chosen.has(t.yahoo!) && chosen.size < MAX_SERIES) chosen.set(t.yahoo!, { label: a.name, actorId: a.id });
            ctx.openDock();
            draw();
          },
        }),
      );
    };
    fill();
    // Les réponses arrivent après : on rafraîchit la section si elle est toujours affichée.
    const iv = window.setInterval(() => {
      if (!box.isConnected) return clearInterval(iv);
      const qid = a.info?.qid ?? '';
      if (!tickers.has(qid)) return;
      const t = tickers.get(qid);
      if (t?.yahoo) {
        const sr = data.get(`${t.yahoo}|1y`);
        if (!sr) fill(); // cotation connue : lance le chargement du cours
        if (!sr || sr instanceof Promise) return;
      }
      fill();
      clearInterval(iv);
    }, 400);
    return box;
  }

  return { dock: { title: 'Bourse', render }, actorSection };
}

export const bourse: AddonModule = {
  manifest: {
    id: 'bourse',
    name: 'Bourse',
    description: 'Les cours des sociétés de la recherche et des matières premières (pétrole, gaz, blé, or…), avec les liens datés en repères. Aussi dans la fiche de chaque société cotée. Source non officielle (Yahoo Finance), pour un usage personnel seulement : cours indicatifs, parfois en retard.',
    author: 'GeopolMe',
    version: '1.0.0',
    apiVersion: 1,
    tags: ['marchés', 'économie'],
    network: [
      { host: 'query1.finance.yahoo.com', why: 'cours des actions et des matières premières (service non officiel)' },
      { host: 'www.wikidata.org', why: 'symbole boursier de chaque société' },
    ],
  },
  activate,
};
