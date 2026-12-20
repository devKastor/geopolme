import { ACTOR_TYPES, LEVELS, LEVEL_RANK, RELATIONS } from '../../shared/catalog';
import type { Actor, Claim, Source } from '../../shared/types';
import { api } from '../api';
import { actorName, app, invalidate, onRender, openPanel, select } from '../app';
import { byId, clear, extLink, h, s, toast } from '../dom';
import { countryName, day, plural, shortModel, usd } from '../format';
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
  return h('span', { class: 'pill' }, swatch(level), level === 'pending' ? 'En vérification' : LEVELS[level].label);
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
  const rels = [...new Set(e.claims.map((c) => RELATIONS[c.relation].label))].slice(0, 3).join(', ');
  return h(
    'li',
    {},
    h(
      'button',
      { type: 'button', onclick: () => select({ kind: 'edge', id: e.key }) },
      swatch(e.level),
      h('span', {}, h('b', {}, actorName(other)), h('div', { class: 'tiny' }, rels)),
      h('span', { class: 'tiny' }, e.contested ? '! ' : '', plural(e.claims.length, 'lien', 'liens')),
    ),
  );
}

// ---------- Acteur ----------

function actorView(id: string): HTMLElement {
  const a = app.run?.actors.find((x) => x.id === id);
  if (!a) return h('p', { class: 'muted' }, 'Cet acteur n’est plus affiché.');
  const edges = relatedOfActor(id).sort((x, y) => (x.level === 'pending' ? 9 : LEVEL_RANK[x.level]) - (y.level === 'pending' ? 9 : LEVEL_RANK[y.level]));
  return h(
    'div',
    {},
    h('div', { class: 'kicker' }, `${ACTOR_TYPES[a.type]} · ${countryName(a.country)}`),
    h('h2', { class: 'headline' }, a.name),
    a.focus ? h('span', { class: 'pill' }, 'Point de départ de la recherche') : null,
    a.aliases.length ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, `Aussi : ${a.aliases.slice(0, 4).join(', ')}`) : null,
    a.type === 'etat' ? null : actorCard(a),
    ...actorSections(a),
    h('h3', {}, `Liens (${edges.length})`),
    edges.length ? h('ul', { class: 'linked' }, ...edges.map((e) => edgeButton(e, id))) : h('p', { class: 'muted small' }, 'Aucun lien visible avec les filtres actuels.'),
    h(
      'div',
      { class: 'row', style: { marginTop: '14px' } },
      h('button', { type: 'button', class: 'btn small', text: 'Cadrer ses liens', onclick: () => map.fitNodes(800, [id, ...edges.map((e) => (e.a === id ? e.b : e.a))]) }),
      h('button', { type: 'button', class: 'btn small', text: `Voir le pays : ${countryName(a.country)}`, onclick: () => select({ kind: 'country', id: a.country }) }),
    ),
  );
}

// Fiche Wikidata et Wikipédia : décrit l'acteur, ne prouve aucun lien.
function actorCard(a: Actor): HTMLElement | null {
  if (a.info === undefined) return null;
  if (a.info === null) return h('p', { class: 'tiny', style: { marginTop: '10px' } }, 'Aucune fiche Wikipédia sûre pour ce nom. Le pays vient de l’IA.');
  const i = a.info;
  const facts = [i.founded ? `Fondée en ${i.founded}` : null, i.country ? `Siège : ${i.place?.name ? `${i.place.name}, ` : ''}${countryName(i.country)}` : null].filter(Boolean).join(' · ');
  return h(
    'section',
    { class: 'fiche' },
    i.description ? h('p', { class: 'fiche-desc' }, i.description.charAt(0).toUpperCase() + i.description.slice(1)) : null,
    facts ? h('div', { class: 'tiny' }, facts) : null,
    a.modelCountry ? h('div', { class: 'pill warn', style: { marginTop: '8px' } }, `Pays corrigé : l’IA disait ${countryName(a.modelCountry)}`) : null,
    a.modelType ? h('div', { class: 'pill warn', style: { marginTop: '8px' } }, `Genre corrigé : l’IA disait ${ACTOR_TYPES[a.modelType].toLowerCase()}`) : null,
    i.extract ? h('p', { class: 'fiche-text' }, i.extract) : null,
    h(
      'div',
      { class: 'fiche-links tiny' },
      i.url ? extLink(i.url, 'Wikipédia') : null,
      extLink(`https://www.wikidata.org/wiki/${i.qid}`, 'Wikidata'),
      i.website ? extLink(i.website, 'Site officiel') : null,
    ),
    h('div', { class: 'tiny muted' }, 'Wikipédia décrit l’acteur. Elle ne prouve pas les liens de la carte.'),
  );
}

// ---------- Lien ----------

function edgeView(key: string): HTMLElement {
  const e = app.edges.get(key);
  if (!e) return h('p', { class: 'muted' }, 'Ce lien n’est plus affiché (filtre ou lien écarté).');
  const sources = sourcesById();
  const domains = new Set(e.claims.map((c) => sources.get(c.sourceId)?.domain).filter(Boolean));
  return h(
    'div',
    {},
    h('div', { class: 'kicker' }, 'Lien'),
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
      h('span', { class: 'pill' }, plural(domains.size, 'site', 'sites')),
      e.independent > 1 ? h('span', { class: 'pill' }, `${e.independent} citations distinctes`) : null,
      e.contested ? h('span', { class: 'pill warn' }, 'Contesté') : null,
    ),
    e.level !== 'pending' ? h('p', { class: 'tiny', style: { marginTop: '8px' } }, `${LEVELS[e.level].label} : ${LEVELS[e.level].help}. Le niveau vient du site de la source, jamais de l’IA.`) : null,
    ...sortClaims(e.claims).map((c) => claimCard(c, sources)),
  );
}

function claimCard(c: Claim, sources: Map<string, Source>): HTMLElement {
  const src = sources.get(c.sourceId);
  const color = c.status === 'proposee' ? '#8391a7' : LEVELS[c.level].color;
  const v = c.verification;
  const checks = h('ul', { class: 'checks' });
  checks.append(h('li', {}, 'Citation retrouvée mot pour mot dans le document'), h('li', {}, 'Les deux acteurs sont nommés dans le document'));
  if (c.status === 'proposee') checks.append(h('li', { class: 'warn' }, 'En attente du vérificateur'));
  if (v) {
    if (v.verdict === 'explicite') checks.append(h('li', {}, `Lien affirmé selon ${shortModel(v.model)}`, v.reason ? ` : ${v.reason}` : ''));
    else checks.append(h('li', { class: 'warn' }, `Le document nomme les deux acteurs sans affirmer ce lien (${shortModel(v.model)})`, v.reason ? ` : ${v.reason}` : ''));
    if (v.sameModel) checks.append(h('li', { class: 'warn' }, 'Vérifié par le même modèle que le chercheur : contrôle moins indépendant'));
  }
  if (c.officialBy === 'acteur') checks.append(h('li', { class: 'warn' }, 'Site officiel de l’acteur lui-même : c’est sa déclaration, pas celle d’un tiers'));
  if (src?.archived) checks.append(h('li', {}, 'Lu dans une copie archivée de la page'));

  const actions = h('div', { class: 'actions' });
  if (reporting === c.id) {
    const ta = h('textarea', { rows: 2, maxlength: 500, placeholder: 'Qu’est-ce qui est faux ?', 'aria-label': 'Raison du signalement' });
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
              toast('Merci. Le signalement est noté dans votre dossier local.');
              invalidate('selection');
            } catch (err) {
              toast((err as Error).message, true);
            }
          },
        },
        ta,
        h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn small primary', text: 'Envoyer' }), h('button', { type: 'button', class: 'btn small', text: 'Annuler', onclick: () => ((reporting = null), invalidate('selection')) })),
      ),
    );
    queueMicrotask(() => ta.focus());
  } else {
    actions.append(h('button', { type: 'button', class: 'btn small', text: 'Signaler une erreur', onclick: () => ((reporting = c.id), invalidate('selection')) }));
    if (src)
      actions.append(
        h('button', {
          type: 'button',
          class: 'btn small',
          text: `Masquer ${src.domain}`,
          title: 'Retire ce site de la carte et des prochaines recherches',
          onclick: async () => {
            app.hidden.add(src.domain);
            invalidate('filters');
            try {
              app.server = await api.block(src.domain);
              toast(`${src.domain} est masqué. Les prochaines recherches ne le liront plus.`);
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
    h('div', { class: 'rel' }, `${actorName(c.a)} ${RELATIONS[c.relation].label} ${actorName(c.b)}`, c.label ? h('span', { class: 'muted' }, ` — ${c.label}`) : null),
    h('blockquote', {}, `« ${c.quote} »`),
    src
      ? h(
          'div',
          { class: 'src' },
          h('b', {}, src.domain),
          extLink(src.url, src.title || 'Ouvrir la source'),
          src.date ? h('span', {}, day(src.date)) : null,
          src.via === 'wikipedia' ? h('span', { class: 'tiny' }, 'Wikipédia') : src.via === 'lien' ? h('span', { class: 'tiny' }, 'référence citée par Wikipédia') : h('span', { class: 'tiny' }, 'actualité GDELT'),
        )
      : null,
    c.eventDate ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, `Date du fait : ${day(c.eventDate)}`) : null,
    checks,
    c.summary ? h('div', { class: 'summary' }, `Résumé de l’IA (${shortModel(c.model)}) : ${c.summary}`) : null,
    ...c.contradictions.map((x) => {
      const xs = sources.get(x.sourceId);
      return h(
        'div',
        { class: 'contra' },
        h('b', {}, 'Contredit ? '),
        xs ? extLink(xs.url, xs.domain) : null,
        h('blockquote', { style: { marginTop: '6px' } }, `« ${x.quote} »`),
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
    h('div', { class: 'kicker' }, 'Pays'),
    h('h2', { class: 'headline' }, countryName(iso)),
    actors.length === 0
      ? h('p', { class: 'muted small' }, app.run ? 'Aucun acteur de ce pays dans cette recherche.' : 'Lancez une recherche : les acteurs de ce pays apparaîtront ici.')
      : h(
          'div',
          {},
          h('p', { class: 'small muted' }, `${plural(actors.length, 'acteur', 'acteurs')} · ${plural(edges.size, 'lien', 'liens')}`),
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
                  h('span', {}, h('b', {}, a.name), h('div', { class: 'tiny' }, ACTOR_TYPES[a.type])),
                  h('span', { class: 'tiny' }, plural(relatedOfActor(a.id).length, 'lien', 'liens')),
                ),
              ),
            ),
          ),
        ),
    h('p', { class: 'tiny', style: { marginTop: '16px' } }, 'Frontières de fait (Natural Earth) : elles ne prennent pas position sur les territoires contestés.'),
  );
}

// ---------- Liste ----------

function listView(): HTMLElement {
  const r = app.run;
  if (!r) return h('div', {}, h('h2', {}, 'Liste des liens'), h('p', { class: 'muted small' }, 'Aucune recherche ouverte.'));
  const sources = sourcesById();
  const rows = [...app.edges.values()].sort((x, y) => (x.level === 'pending' ? 9 : LEVEL_RANK[x.level]) - (y.level === 'pending' ? 9 : LEVEL_RANK[y.level]));
  const table = h('table', { class: 'links' });
  table.append(h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Lien'), h('th', { scope: 'col' }, 'Niveau'), h('th', { scope: 'col' }, 'Sources'))));
  const tb = h('tbody');
  for (const e of rows) {
    const rels = [...new Set(e.claims.map((c) => RELATIONS[c.relation].label))].join(', ');
    const doms = new Set(e.claims.map((c) => sources.get(c.sourceId)?.domain));
    tb.append(
      h(
        'tr',
        {},
        h('td', {}, h('button', { type: 'button', onclick: () => select({ kind: 'edge', id: e.key }) }, h('b', {}, actorName(e.a)), ` ${rels} `, h('b', {}, actorName(e.b)))),
        h('td', {}, levelPill(e.level), e.contested ? h('div', { class: 'tiny', style: { color: '#ffd98a' } }, 'contesté') : null),
        h('td', { class: 'tiny' }, String(doms.size)),
      ),
    );
  }
  table.append(tb);
  const rejected = r.claims.filter((c) => c.status === 'rejetee');
  const det = h('details', { style: { marginTop: '16px' } }, h('summary', { class: 'small', style: { cursor: 'pointer' } }, `Écartés par les contrôles (${rejected.length})`));
  const ul = h('ul', { class: 'small muted', style: { paddingLeft: '18px' } });
  for (const c of rejected.slice(0, 80)) ul.append(h('li', { style: { marginBottom: '6px' } }, `${actorName(c.a)} ${RELATIONS[c.relation].label} ${actorName(c.b)} — `, h('i', {}, c.rejectReason ?? 'raison inconnue')));
  det.append(h('p', { class: 'tiny' }, 'Liens proposés par une IA puis refusés : citation introuvable, acteur absent du document, lien non affirmé, ou règle de prudence. Ils ne vont jamais sur la carte.'), ul);
  const offMap = r.actors.filter((a) => !map.hasPosition(a));
  return h(
    'div',
    {},
    h('h2', {}, `Liste des liens (${rows.length})`),
    h('p', { class: 'tiny' }, 'Même contenu que la carte, avec les filtres actuels.'),
    rows.length ? table : h('p', { class: 'muted small' }, 'Aucun lien visible.'),
    offMap.length ? h('p', { class: 'tiny' }, `Hors carte (pays inconnu) : ${offMap.map((a) => a.name).join(', ')}`) : null,
    det,
  );
}

// ---------- Marchés ----------

function marketsView(): HTMLElement {
  const list = app.run?.markets ?? [];
  return h(
    'div',
    {},
    h('h2', {}, 'Marchés de prédiction'),
    h('div', { class: 'notice info' }, 'Contexte seulement. Une cote Polymarket dit ce que des parieurs anticipent, pas ce qui est vrai. Elle n’est jamais un lien sur la carte. Polymarket n’est pas offert partout : vérifiez la loi de votre pays avant d’y parier.'),
    list.length === 0
      ? h('p', { class: 'muted small', style: { marginTop: '12px' } }, app.run ? 'Aucun marché actif trouvé sur ce sujet.' : 'Lancez une recherche.')
      : h(
          'div',
          {},
          ...list.map((m) =>
            h(
              'div',
              { class: 'market' },
              h('div', { class: 'small' }, extLink(m.url, m.question)),
              m.probability !== null
                ? h('div', {}, h('div', { class: 'bar' }, h('span', { style: { width: `${Math.round(m.probability * 100)}%` } })), h('div', { class: 'tiny' }, `« Oui » coté ${Math.round(m.probability * 100)} %`, m.volume ? ` · volume ${usd(m.volume)}` : '', m.endDate ? ` · échéance ${day(m.endDate.slice(0, 10))}` : ''))
                : null,
            ),
          ),
        ),
    h('p', { class: 'tiny', style: { marginTop: '14px' } }, 'Les cours de bourse viendront plus tard : les données gratuites ont souvent des licences restrictives.'),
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
    h('h2', {}, 'Historique'),
    h('p', { class: 'tiny' }, 'Vos recherches restent sur cet ordinateur. Les ouvrir ne coûte rien : la carte se rejoue.'),
    app.server?.hasDemo ? h('div', { class: 'card', style: { marginBottom: '10px' } }, h('b', {}, 'Démo'), h('div', { class: 'tiny' }, 'Recherche enregistrée, à rejouer sans clé ni frais.'), h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { type: 'button', class: 'btn small', text: 'Rejouer', onclick: () => open(null) }))) : null,
    runs.length === 0
      ? h('p', { class: 'muted small' }, 'Aucune recherche enregistrée.')
      : h(
          'div',
          { class: 'stack' },
          ...runs.map((r) =>
            h(
              'div',
              { class: 'card' },
              h('b', {}, r.question),
              h('div', { class: 'tiny' }, `${new Date(r.createdAt).toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' })} · ${plural(r.confirmed, 'lien confirmé', 'liens confirmés')}${r.status === 'en_cours' ? ' · en cours' : r.status === 'arrete' ? ' · arrêtée' : r.status === 'erreur' ? ' · erreur' : ''}`),
              h(
                'div',
                { class: 'row', style: { marginTop: '8px' } },
                h('button', { type: 'button', class: 'btn small', text: 'Ouvrir', onclick: () => open(r.id) }),
                h('button', {
                  type: 'button',
                  class: 'btn small danger',
                  text: 'Supprimer',
                  onclick: async () => {
                    if (!confirm(`Supprimer la recherche « ${r.question} » ? Elle sera effacée de cet ordinateur.`)) return;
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
