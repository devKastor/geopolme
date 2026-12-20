import { needsLicence, openLicence } from './ui/licence';
import './styles.css';
import { api, STATIC, WEB } from './api';
import { actorName, app, invalidate, onRender, openPanel, select, type Panel } from './app';
import { byId, clear, h, toast } from './dom';
import { countryName } from './format';
import { lang, lvlName, relName, setLang, t, translateDom, typeName } from './i18n';
import { WorldMap, type Target } from './map/map';
import { loadCountries } from './map/world';
import { openRecorded, startLive } from './runs';
import { initAgents } from './ui/agents';
import { initAddons } from './addons/host';
import { initDrawer } from './ui/drawer';
import { initModulesPanel } from './ui/modules';
import { initLegend } from './ui/legend';
import { initSearch } from './ui/search';
import { openSettings } from './ui/settings';

translateDom();

// Choix de la langue : FR / EN dans la barre d'outils.
const langBtn = h('button', { type: 'button', class: 'lang', 'aria-label': t('lang.switch'), text: lang === 'fr' ? 'EN' : 'FR', onclick: () => setLang(lang === 'fr' ? 'en' : 'fr') });
byId('toolbar').append(langBtn);

const tooltip = byId('tooltip');

const map = new WorldMap(byId('map') as unknown as SVGSVGElement, loadCountries(), {
  select: (t) => select(t),
  hover: (t, ev) => showTooltip(t, ev),
});
map.fitWorld();

function showTooltip(tg: Target | null, ev: MouseEvent | null): void {
  if (!tg || !ev || !app.run) {
    tooltip.hidden = true;
    return;
  }
  clear(tooltip);
  if (tg.kind === 'actor') {
    const a = app.run.actors.find((x) => x.id === tg.id);
    if (!a) return;
    const n = [...app.edges.values()].filter((e) => e.a === a.id || e.b === a.id).length;
    tooltip.append(h('div', { class: 't' }, a.name), h('div', { class: 's' }, `${typeName(a.type)} · ${countryName(a.country)} · ${t('n.link', { n })}`));
    if (a.info?.description) tooltip.append(h('div', { class: 's' }, a.info.description));
  } else if (tg.kind === 'edge') {
    const e = app.edges.get(tg.id);
    if (!e) return;
    const rels = [...new Set(e.claims.map((c) => relName(c.relation)))].slice(0, 3).join(', ');
    tooltip.append(
      h('div', { class: 't' }, `${actorName(e.a)} ↔ ${actorName(e.b)}`),
      h('div', { class: 's' }, rels),
      h('div', { class: 's' }, lvlName(e.level), ' · ', t('n.claim', { n: e.claims.length }), e.contested ? ` · ${t('contested')}` : ''),
    );
  }
  tooltip.hidden = false;
  const x = Math.min(ev.clientX + 14, window.innerWidth - tooltip.offsetWidth - 8);
  const y = Math.min(ev.clientY + 14, window.innerHeight - tooltip.offsetHeight - 8);
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;
}

// Ce qui s'allume quand on choisit un acteur, un lien ou un pays.
function related(t: Target): { actors: Set<string>; edges: Set<string> } {
  const actors = new Set<string>();
  const edges = new Set<string>();
  const touch = (ids: Set<string>) => {
    for (const e of app.edges.values()) {
      if (ids.has(e.a) || ids.has(e.b)) {
        edges.add(e.key);
        actors.add(e.a);
        actors.add(e.b);
      }
    }
  };
  if (t.kind === 'edge') {
    const e = app.edges.get(t.id);
    if (e) {
      edges.add(e.key);
      actors.add(e.a);
      actors.add(e.b);
    }
  } else if (t.kind === 'actor') {
    actors.add(t.id);
    touch(new Set([t.id]));
  } else {
    const ids = new Set((app.run?.actors ?? []).filter((a) => a.country === t.id).map((a) => a.id));
    for (const id of ids) actors.add(id);
    touch(ids);
  }
  return { actors, edges };
}

let lastRunId: string | null = null;
onRender((why) => {
  const r = app.run;
  if (why.has('run') || why.has('filters')) {
    if ((r?.id ?? null) !== lastRunId) {
      lastRunId = r?.id ?? null;
      map.reset();
      if (!r) map.fitWorld(900);
    }
    if (r) {
      const focus = r.actors.find((a) => a.focus)?.id ?? null;
      map.sync(r.actors, app.edges, { focusId: focus, animate: app.animate && (app.mode !== 'static' || app.story), speed: app.mode === 'replay' ? Math.min(app.speed, 2) : 1 });
    }
    // Compteurs de la barre d'outils.
    setCount('list', r ? app.edges.size : null);
    setCount('markets', r ? r.markets.length : null);
    byId('welcome').hidden = !!r || localStorage.getItem('geopolme.welcome') === 'vu';
  }
  if (why.has('selection') || why.has('run') || why.has('filters')) {
    const t = app.selection;
    if (t) map.highlight(t, related(t));
    else if (app.focus) map.highlight({ kind: 'edge', id: 'module' }, app.focus);
    else map.highlight(null);
  }
});

function setCount(tab: string, n: number | null): void {
  const b = document.querySelector<HTMLButtonElement>(`#toolbar [data-tab="${tab}"]`);
  if (!b) return;
  b.querySelector('.count')?.remove();
  if (n !== null) b.append(h('span', { class: 'count' }, String(n)));
}

// ---------- Barre d'outils, clavier ----------

document.querySelectorAll<HTMLButtonElement>('#toolbar [data-tab]').forEach((b) => {
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    if (b.dataset.tab === 'history') void refreshServer();
    openPanel(b.dataset.tab as Panel);
  });
});
byId('open-settings').addEventListener('click', openSettings);

// Téléphone : le panneau de gauche devient un tiroir en bas, qu'on agrandit d'un geste.
byId('sheet-toggle').addEventListener('click', () => {
  const open = byId('left').classList.toggle('open');
  byId('sheet-toggle').setAttribute('aria-expanded', String(open));
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || byId<HTMLDialogElement>('settings').open) return;
  if (app.selection) select(null);
  else if (app.panel) openPanel(null);
});

// ---------- Accueil ----------

async function playDemo(): Promise<void> {
  try {
    openRecorded(await api.demo(), 1);
  } catch (err) {
    toast((err as Error).message, true);
  }
}
document.addEventListener('geopolme:demo', () => void playDemo());

function renderWelcome(): void {
  const w = byId('welcome');
  clear(w);
  const close = () => {
    localStorage.setItem('geopolme.welcome', 'vu');
    w.hidden = true;
  };
  w.append(
    h('h2', {}, t('tagline')),
    h('p', {}, t('welcome')),
    h('p', { class: 'disclaimer' }, t('disclaimer')),
    h(
      'div',
      { class: 'row' },
      app.server?.hasDemo ? h('button', { type: 'button', class: 'btn primary', text: t('demo'), onclick: () => (close(), void playDemo()) }) : null,
      h('button', { type: 'button', class: 'btn', text: t('settings'), onclick: () => (close(), openSettings()) }),
      h('button', { type: 'button', class: 'btn', text: t('close'), onclick: close }),
    ),
  );
}

// ---------- Démarrage ----------

async function refreshServer(): Promise<void> {
  try {
    app.server = await api.state();
    invalidate('server');
  } catch (err) {
    toast(`${t('offline')} ${(err as Error).message}`, true);
  }
}

initSearch({ openSettings });
initAgents();
initDrawer(map);
initLegend();
initAddons(map);
initModulesPanel();

window.addEventListener('resize', () => {
  if (!app.run) map.fitWorld();
});

// Suit une recherche lancée ailleurs (autre onglet, script, page rechargée) sans recharger la page.
async function followActive(): Promise<void> {
  const active = app.server?.activeRunId;
  if (!active || (app.mode === 'live' && app.run?.id === active)) return;
  try {
    const file = await api.run(active);
    if (app.server?.activeRunId !== active) return;
    startLive(active, file.state);
    toast(`${t('run.live')} : ${file.state.question}`);
  } catch {
    /* elle vient de finir */
  }
}

// La page reste vivante : l'état du serveur est relu toutes les 4 secondes (serveur local, appel léger).
let offline = false;
async function watchServer(): Promise<void> {
  let s: typeof app.server;
  try {
    s = await api.state();
  } catch {
    if (!offline) toast(t('offline'), true);
    offline = true;
    return;
  }
  if (offline) toast(t('online'));
  offline = false;
  const before = app.server;
  app.server = s;
  const changed =
    before?.activeRunId !== s.activeRunId ||
    before?.runs.length !== s.runs.length ||
    before?.runs.map((r) => `${r.id}:${r.status}`).join() !== s.runs.map((r) => `${r.id}:${r.status}`).join() ||
    before?.providers.map((p) => `${p.id}:${p.ready}`).join() !== s.providers.map((p) => `${p.id}:${p.ready}`).join();
  if (changed) invalidate('server');
  await followActive();
}

void (async () => {
  await refreshServer();
  renderWelcome();
  invalidate('run');
  if (STATIC) return void playDemo();
  if (needsLicence()) openLicence(() => void playDemo());
  // Version web : la recherche vit dans cet onglet. Le navigateur demande confirmation avant de le quitter.
  if (WEB) window.addEventListener('beforeunload', (ev) => {
    if (app.server?.activeRunId) ev.preventDefault();
  });
  await followActive();
  window.setInterval(() => void watchServer(), 4000);
})();
