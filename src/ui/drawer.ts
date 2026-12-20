import { LEVELS, LEVEL_RANK } from '../../shared/catalog';
import { locale, lvlName, relName, t, typeName } from '../i18n';
import type { Actor, Claim, Source } from '../../shared/types';
import { api } from '../api';
import { actorName, app, invalidate, onRender, openPanel, select } from '../app';
import { byId, clear, extLink, h, s, toast } from '../dom';
import { countryName, day, shortModel, usd } from '../format';
import { shapeFor, type WorldMap } from '../map/map';
import type { EdgeModel } from '../model';
import { openRecorded } from '../runs';
import { usageView } from './usage';
import { modulesView } from './modules';
import { actorSections } from '../addons/host';

let map: WorldMap;
let reporting: string | null = null; // affirmation en cours de signalement

export function initDrawer(m: WorldMap): void {
  map = m;
  const drawer = byId('drawer');
  drawer.querySelector('.close')!.addEventListener('click', () => (app.selection ? select(null) : openPanel(null)));
  onRender((why) => {
    const busy = drawer.contains(document.activeElement) && document.activeElement?.tagName === 'TEXTAREA';
    if (why.has('panel') || why.has('selection') || why.has('server') || ((why.has('run') || why.has('filters')) && !busy)) render();
  });
}

function render(): void {
  const drawer = byId('drawer');
  const body = byId('drawer-body');
  const scroll = drawer.scrollTop;
  const same = drawer.dataset.view === viewKey();
  clear(body);
  drawer.hidden = app.panel === null;
  map.setRightInset(drawer.hidden ? 16 : 442);
  document.querySelectorAll<HTMLButtonElement>('#toolbar [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === app.panel)));
  if (drawer.hidden) return;
  drawer.dataset.view = viewKey();
  const sel = app.selection;
  if (app.panel === 'details' && sel) {
    if (sel.kind === 'actor') body.append(actorView(sel.id));
    else if (sel.kind === 'edge') body.append(edgeView(sel.id));
    else body.append(countryView(sel.id));
  } else if (app.panel === 'list') body.append(listView());
  else if (app.panel === 'markets') body.append(marketsView());
  else if (app.panel === 'history') body.append(historyView());
  else if (app.panel === 'usage') body.append(usageView());
  else if (app.panel === 'modules') body.append(modulesView());
  if (same) drawer.scrollTop = scroll;
}

function viewKey(): string {
  return `${app.panel}:${app.selection?.kind ?? ''}:${app.selection?.id ?? ''}`;
}

// ---------- Petits morceaux ----------

function swatch(level: EdgeModel['level']): SVGSVGElement {
  const color = level === 'pending' ? '#8391a7' : LEVELS[level].color;
  const dash = level === 'pending' ? '2 4' : LEVELS[level].dash;
  const svg = s('svg', { width: 26, height: 8, viewBox: '0 0 26 8', 'aria-hidden': 'true' });
  const line = s('line', { x1: 1, y1: 4, x2: 25, y2: 4, stroke: color, 'stroke-width': 2.4, 'stroke-linecap': 'round' });
  if (dash) line.setAttribute('stroke-dasharray', dash);
  svg.append(line);
  return svg;
}

function levelPill(level: EdgeModel['level']): HTMLElement {
  return h('span', { class: 'pill' }, swatch(level), level === 'pending' ? lvlName('pending') : lvlName(level));
}

function actorIcon(a: Actor): SVGSVGElement {
  const svg = s('svg', { width: 16, height: 16, viewBox: '-8 -8 16 16', class: 'icon', 'aria-hidden': 'true' });
  svg.append(shapeFor(a.type, 4));
  return svg;
}

function sourcesById(): Map<string, Source> {
  return new Map((app.run?.sources ?? []).map((x) => [x.id, x]));
}

function relatedOfActor(id: string): EdgeModel[] {
  return [...app.edges.values()].filter((e) => e.a === id || e.b === id);
}

function sortClaims(list: Claim[]): Claim[] {
  const rank = (c: Claim) => (c.status === 'confirmee' ? 0 : c.status === 'mention' ? 10 : 20) + LEVEL_RANK[c.level];
  return [...list].sort((x, y) => rank(x) - rank(y));
}

function edgeButton(e: EdgeModel, from: string): HTMLElement {
  const other = e.a === from ? e.b : e.a;
  const rels = [...new Set(e.claims.map((c) => relName(c.relation)))].slice(0, 3).join(', ');
  return h(
    'li',
    {},
    h(
      'button',
      { type: 'button', onclick: () => select({ kind: 'edge', id: e.key }) },
      swatch(e.level),
      h('span', {}, h('b', {}, actorName(other)), h('div', { class: 'tiny' }, rels)),
      h('span', { class: 'tiny' }, e.contested ? '! ' : '', t('n.link', { n: e.claims.length })),
    ),
  );
}

// ---------- Acteur ----------

function actorView(id: string): HTMLElement {
  const a = app.run?.actors.find((x) => x.id === id);
  if (!a) return h('p', { class: 'muted' }, t('gone'));
  const edges = relatedOfActor(id).sort((x, y) => (x.level === 'pending' ? 9 : LEVEL_RANK[x.level]) - (y.level === 'pending' ? 9 : LEVEL_RANK[y.level]));
  return h(
    'div',
    {},
    h('div', { class: 'kicker' }, `${typeName(a.type)} · ${countryName(a.country)}`),
    h('h2', { class: 'headline' }, a.name),
    a.focus ? h('span', { class: 'pill' }, t('actor.focus')) : null,
    a.aliases.length ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, `${t('actor.aka')} ${a.aliases.slice(0, 4).join(', ')}`) : null,
    a.type === 'etat' ? null : actorCard(a),
    ...actorSections(a),
    h('h3', {}, `${t('links')} (${edges.length})`),
    edges.length ? h('ul', { class: 'linked' }, ...edges.map((e) => edgeButton(e, id))) : h('p', { class: 'muted small' }, t('none')),
    h(
      'div',
      { class: 'row', style: { marginTop: '14px' } },
      h('button', { type: 'button', class: 'btn small', text: t('actor.frame'), onclick: () => map.fitNodes(800, [id, ...edges.map((e) => (e.a === id ? e.b : e.a))]) }),
      h('button', { type: 'button', class: 'btn small', text: countryName(a.country), onclick: () => select({ kind: 'country', id: a.country }) }),
    ),
  );
}

// Fiche Wikidata et Wikipédia : décrit l'acteur, ne prouve aucun lien.
function actorCard(a: Actor): HTMLElement | null {
  if (a.info === undefined) return null;
  if (a.info === null) return null;
  const i = a.info;
  const facts = [i.founded ? t('actor.founded', { y: i.founded }) : null, i.country ? `${t('actor.hq')} ${i.place?.name ? `${i.place.name}, ` : ''}${countryName(i.country)}` : null].filter(Boolean).join(' · ');
  return h(
    'section',
    { class: 'fiche' },
    i.description ? h('p', { class: 'fiche-desc' }, i.description.charAt(0).toUpperCase() + i.description.slice(1)) : null,
    facts ? h('div', { class: 'tiny' }, facts) : null,
    a.modelCountry ? h('div', { class: 'pill warn', style: { marginTop: '8px' } }, t('actor.fixedCountry', { x: countryName(a.modelCountry) })) : null,
    a.modelType ? h('div', { class: 'pill warn', style: { marginTop: '8px' } }, t('actor.fixedType', { x: typeName(a.modelType).toLowerCase() })) : null,
    i.extract ? h('p', { class: 'fiche-text' }, i.extract) : null,
    h(
      'div',
      { class: 'fiche-links tiny' },
      i.url ? extLink(i.url, 'Wikipedia') : null,
      extLink(`https://www.wikidata.org/wiki/${i.qid}`, 'Wikidata'),
      i.website ? extLink(i.website, t('actor.site')) : null,
    ),
  );
}

// ---------- Lien ----------

function edgeView(key: string): HTMLElement {
  const e = app.edges.get(key);
  if (!e) return h('p', { class: 'muted' }, t('gone'));
  const sources = sourcesById();
  const domains = new Set(e.claims.map((c) => sources.get(c.sourceId)?.domain).filter(Boolean));
  return h(
    'div',
    {},
    h('div', { class: 'kicker' }, t('edge')),
    h(
      'h2',
      { class: 'headline' },
      h('button', { type: 'button', class: 'linklike', style: { color: 'inherit', textDecoration: 'none' }, text: actorName(e.a), onclick: () => select({ kind: 'actor', id: e.a }) }),
      ' ↔ ',
      h('button', { type: 'button', class: 'linklike', style: { color: 'inherit', textDecoration: 'none' }, text: actorName(e.b), onclick: () => select({ kind: 'actor', id: e.b }) }),
    ),
    h(
      'div',
      { class: 'row' },
      levelPill(e.level),
      h('span', { class: 'pill' }, t('n.site', { n: domains.size })),
      e.independent > 1 ? h('span', { class: 'pill' }, t('n.quotes', { n: e.independent })) : null,
      e.contested ? h('span', { class: 'pill warn' }, t('contested')) : null,
    ),
    ...sortClaims(e.claims).map((c) => claimCard(c, sources)),
  );
}

function claimCard(c: Claim, sources: Map<string, Source>): HTMLElement {
  const src = sources.get(c.sourceId);
  const color = c.status === 'proposee' ? '#8391a7' : LEVELS[c.level].color;
  const v = c.verification;
  const checks = h('ul', { class: 'checks' });
  checks.append(h('li', {}, t('chk.quote')), h('li', {}, t('chk.actors')));
  if (c.status === 'proposee') checks.append(h('li', { class: 'warn' }, t('chk.pending')));
  if (v) {
    if (v.verdict === 'explicite') checks.append(h('li', {}, t('chk.ok', { m: shortModel(v.model) }), v.reason ? ` : ${v.reason}` : ''));
    else checks.append(h('li', { class: 'warn' }, t('chk.mention', { m: shortModel(v.model) }), v.reason ? ` : ${v.reason}` : ''));
    if (v.sameModel) checks.append(h('li', { class: 'warn' }, t('chk.same')));
  }
  if (c.officialBy === 'acteur') checks.append(h('li', { class: 'warn' }, t('chk.self')));
  if (src?.archived) checks.append(h('li', {}, t('chk.archive')));

  const actions = h('div', { class: 'actions' });
  if (reporting === c.id) {
    const ta = h('textarea', { rows: 2, maxlength: 500, placeholder: t('report.what'), 'aria-label': t('report.what') });
    actions.append(
      h(
        'form',
        {
          class: 'stack',
          style: { width: '100%' },
          onsubmit: async (ev: Event) => {
            ev.preventDefault();
            try {
              await api.report(app.run!.id, c.id, ta.value);
              reporting = null;
              toast(t('report.done'));
              invalidate('selection');
            } catch (err) {
              toast((err as Error).message, true);
            }
          },
        },
        ta,
        h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn small primary', text: t('send') }), h('button', { type: 'button', class: 'btn small', text: t('cancel'), onclick: () => ((reporting = null), invalidate('selection')) })),
      ),
    );
    queueMicrotask(() => ta.focus());
  } else {
    actions.append(h('button', { type: 'button', class: 'btn small', text: t('report'), onclick: () => ((reporting = c.id), invalidate('selection')) }));
    if (src)
      actions.append(
        h('button', {
          type: 'button',
          class: 'btn small',
          text: t('hide', { x: src.domain }),
          onclick: async () => {
            app.hidden.add(src.domain);
            invalidate('filters');
            try {
              app.server = await api.block(src.domain);
              toast(t('hidden', { x: src.domain }));
            } catch (err) {
              toast((err as Error).message, true);
            }
          },
        }),
      );
  }

  return h(
    'article',
    { class: 'claim', style: { '--lvl': color } as unknown as Record<string, string> },
    h('div', { class: 'rel' }, `${actorName(c.a)} ${relName(c.relation)} ${actorName(c.b)}`, c.label ? h('span', { class: 'muted' }, ` — ${c.label}`) : null),
    h('blockquote', {}, t('q', { x: c.quote })),
    src
      ? h(
          'div',
          { class: 'src' },
          h('b', {}, src.domain),
          extLink(src.url, src.title || src.domain),
          src.date ? h('span', {}, day(src.date)) : null,
        )
      : null,
    c.eventDate ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, day(c.eventDate)) : null,
    checks,
    c.quoteTr ? h('div', { class: 'tiny' }, t('quoteTr'), ' ', c.quoteTr) : null,
    c.summary ? h('div', { class: 'summary' }, c.summary) : null,
    ...c.contradictions.map((x) => {
      const xs = sources.get(x.sourceId);
      return h(
        'div',
        { class: 'contra' },
        h('b', {}, t('contra')),
        xs ? extLink(xs.url, xs.domain) : null,
        h('blockquote', { style: { marginTop: '6px' } }, t('q', { x: x.quote })),
        h('div', { class: 'tiny' }, `${x.explanation} (${shortModel(x.model)})`),
      );
    }),
    actions,
  );
}

// ---------- Pays ----------

function countryView(iso: string): HTMLElement {
  const actors = (app.run?.actors ?? []).filter((a) => a.country === iso && relatedOfActor(a.id).length > 0);
  const edges = new Set<string>();
  for (const a of actors) for (const e of relatedOfActor(a.id)) edges.add(e.key);
  return h(
    'div',
    {},
    h('div', { class: 'kicker' }, t('country')),
    h('h2', { class: 'headline' }, countryName(iso)),
    actors.length === 0
      ? h('p', { class: 'muted small' }, t('none'))
      : h(
          'div',
          {},
          h('p', { class: 'small muted' }, `${t('n.actor', { n: actors.length })} · ${t('n.link', { n: edges.size })}`),
          h(
            'ul',
            { class: 'linked' },
            ...actors.map((a) =>
              h(
                'li',
                {},
                h(
                  'button',
                  { type: 'button', onclick: () => select({ kind: 'actor', id: a.id }) },
                  actorIcon(a),
                  h('span', {}, h('b', {}, a.name), h('div', { class: 'tiny' }, typeName(a.type))),
                  h('span', { class: 'tiny' }, t('n.link', { n: relatedOfActor(a.id).length })),
                ),
              ),
            ),
          ),
        ),
  );
}

// ---------- Liste ----------

function listView(): HTMLElement {
  const r = app.run;
  if (!r) return h('div', {}, h('h2', {}, t('list')));
  const sources = sourcesById();
  const rows = [...app.edges.values()].sort((x, y) => (x.level === 'pending' ? 9 : LEVEL_RANK[x.level]) - (y.level === 'pending' ? 9 : LEVEL_RANK[y.level]));
  const table = h('table', { class: 'links' });
  table.append(h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('edge')), h('th', { scope: 'col' }, t('level')), h('th', { scope: 'col' }, t('sources')))));
  const tb = h('tbody');
  for (const e of rows) {
    const rels = [...new Set(e.claims.map((c) => relName(c.relation)))].join(', ');
    const doms = new Set(e.claims.map((c) => sources.get(c.sourceId)?.domain));
    tb.append(
      h(
        'tr',
        {},
        h('td', {}, h('button', { type: 'button', onclick: () => select({ kind: 'edge', id: e.key }) }, h('b', {}, actorName(e.a)), ` ${rels} `, h('b', {}, actorName(e.b)))),
        h('td', {}, levelPill(e.level), e.contested ? h('div', { class: 'tiny', style: { color: '#ffd98a' } }, t('contested')) : null),
        h('td', { class: 'tiny' }, String(doms.size)),
      ),
    );
  }
  table.append(tb);
  const rejected = r.claims.filter((c) => c.status === 'rejetee');
  const det = h('details', { style: { marginTop: '16px' } }, h('summary', { class: 'small', style: { cursor: 'pointer' } }, `${t('rejected')} (${rejected.length})`));
  const ul = h('ul', { class: 'small muted', style: { paddingLeft: '18px' } });
  for (const c of rejected.slice(0, 80)) ul.append(h('li', { style: { marginBottom: '6px' } }, `${actorName(c.a)} ${relName(c.relation)} ${actorName(c.b)} — `, h('i', {}, c.rejectReason ?? '?')));
  det.append(ul);
  const offMap = r.actors.filter((a) => !map.hasPosition(a));
  return h(
    'div',
    {},
    h('h2', {}, `${t('list')} (${rows.length})`),
    rows.length ? table : h('p', { class: 'muted small' }, t('none')),
    offMap.length ? h('p', { class: 'tiny' }, `${t('offmap')} ${offMap.map((a) => a.name).join(', ')}`) : null,
    det,
  );
}

// ---------- Marchés ----------

function marketsView(): HTMLElement {
  const list = app.run?.markets ?? [];
  return h(
    'div',
    {},
    h('h2', {}, t('markets')),
    h('p', { class: 'tiny' }, t('markets.note')),
    list.length === 0
      ? h('p', { class: 'muted small', style: { marginTop: '12px' } }, t('none'))
      : h(
          'div',
          {},
          ...list.map((m) =>
            h(
              'div',
              { class: 'market' },
              h('div', { class: 'small' }, extLink(m.url, m.question)),
              m.probability !== null
                ? h('div', {}, h('div', { class: 'bar' }, h('span', { style: { width: `${Math.round(m.probability * 100)}%` } })), h('div', { class: 'tiny' }, t('markets.yes', { p: Math.round(m.probability * 100) }), m.volume ? ` · ${usd(m.volume)}` : '', m.endDate ? ` · ${day(m.endDate.slice(0, 10))}` : ''))
                : null,
            ),
          ),
        ),
  );
}

// ---------- Historique ----------

function historyView(): HTMLElement {
  const runs = app.server?.runs ?? [];
  const open = async (id: string | null) => {
    try {
      const file = id ? await api.run(id) : await api.demo();
      openRecorded(file, id ? 3 : 1);
      openPanel(null);
    } catch (err) {
      toast((err as Error).message, true);
    }
  };
  return h(
    'div',
    {},
    h('h2', {}, t('history')),
    app.server?.hasDemo ? h('div', { class: 'card', style: { marginBottom: '10px' } }, h('b', {}, t('demo')), h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { type: 'button', class: 'btn small', text: t('replay'), onclick: () => open(null) }))) : null,
    runs.length === 0
      ? h('p', { class: 'muted small' }, t('none'))
      : h(
          'div',
          { class: 'stack' },
          ...runs.map((r) =>
            h(
              'div',
              { class: 'card' },
              h('b', {}, r.question),
              h('div', { class: 'tiny' }, `${new Date(r.createdAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })} · ${t('n.confirmed', { n: r.confirmed })}${r.status === 'fini' ? '' : ` · ${t(`st.${r.status}` as 'st.en_cours')}`}`),
              h(
                'div',
                { class: 'row', style: { marginTop: '8px' } },
                h('button', { type: 'button', class: 'btn small', text: t('open'), onclick: () => open(r.id) }),
                h('button', {
                  type: 'button',
                  class: 'btn small danger',
                  text: t('delete'),
                  onclick: async () => {
                    if (!confirm(t('delete.confirm', { x: r.question }))) return;
                    try {
                      await api.deleteRun(r.id);
                      app.server = await api.state();
                      invalidate('server');
                    } catch (err) {
                      toast((err as Error).message, true);
                    }
                  },
                }),
              ),
            ),
          ),
        ),
  );
}
