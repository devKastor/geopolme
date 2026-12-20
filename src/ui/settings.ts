import type { ModelRef } from '../../shared/types';
import { api, type ProviderState, type ServerState, type Team } from '../api';
import { app, invalidate } from '../app';
import { byId, clear, extLink, h, toast } from '../dom';
import { shortModel } from '../format';

const dialog = () => byId<HTMLDialogElement>('settings');
let draft: Team | null = null;

export function openSettings(): void {
  draft = null;
  render();
  if (!dialog().open) dialog().showModal();
}

function setServer(s: ServerState): void {
  app.server = s;
  invalidate('server');
  render();
}

async function act(fn: () => Promise<ServerState>, ok?: string): Promise<void> {
  try {
    setServer(await fn());
    if (ok) toast(ok);
  } catch (err) {
    toast((err as Error).message, true);
  }
}

function refKey(r: ModelRef | null): string {
  return r ? `${r.provider}:${r.model}` : '';
}

function parseRef(v: string): ModelRef | null {
  const i = v.indexOf(':');
  return i > 0 ? ({ provider: v.slice(0, i), model: v.slice(i + 1) } as ModelRef) : null;
}

function render(): void {
  const s = app.server;
  const root = dialog();
  clear(root);
  if (!s) return;
  draft ??= structuredClone(s.team);
  const team = draft;

  const body = h('div', { class: 'settings-body' });
  body.append(
    h('div', { class: 'row' }, h('h2', { style: { margin: 0, fontSize: '18px' } }, 'Réglages'), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn small', text: 'Fermer', onclick: () => dialog().close() })),
    h('p', { class: 'small muted' }, 'Vos clés restent sur cet ordinateur, dans ~/.config/geopolme (lisible par vous seul). Elles ne vont qu’au fournisseur concerné, jamais ailleurs. Chaque recherche est payée sur vos propres comptes.'),
    h('h3', {}, 'Fournisseurs d’IA'),
    h('div', { class: 'providers' }, ...s.providers.map(providerCard)),
  );

  // Équipe
  const options = s.providers.filter((p) => p.ready).flatMap((p) => p.models.map((m) => `${p.id}:${m}`));
  const pick = (value: ModelRef | null, onChange: (r: ModelRef | null) => void, empty: string) => {
    const sel = h('select', {});
    sel.append(h('option', { value: '', text: empty }));
    const v = refKey(value);
    const list = v && !options.includes(v) ? [v, ...options] : options;
    for (const o of list) sel.append(h('option', { value: o, text: shortModel(o), selected: o === v }));
    sel.addEventListener('change', () => onChange(parseRef(sel.value)));
    return sel;
  };
  const grid = h('div', { class: 'team' });
  grid.append(h('span', { class: 'lbl' }, 'Chef d’équipe'), pick(team.chef, (r) => (team.chef = r), '— choisir —'));
  for (let i = 0; i < 5; i++) {
    grid.append(
      h('span', { class: 'lbl' }, `Chercheur ${i + 1}`),
      pick(team.chercheurs[i] ?? null, (r) => {
        const list = [...team.chercheurs];
        if (r) list[i] = r;
        else list.splice(i, 1);
        team.chercheurs = list.filter(Boolean);
        render();
      }, i === 0 ? 'comme le chef' : 'comme le chercheur 1'),
    );
  }
  grid.append(h('span', { class: 'lbl' }, 'Vérificateur'), pick(team.verificateur, (r) => (team.verificateur = r), 'comme le chef'));
  grid.append(h('span', { class: 'lbl' }, 'Contradicteur'), pick(team.contradicteur, (r) => (team.contradicteur = r), 'aucun'));

  // Prix manquants
  const used = [team.chef, ...team.chercheurs, team.verificateur, team.contradicteur].filter((r): r is ModelRef => !!r);
  const unknown = [...new Set(used.map(refKey))].filter((k) => !s.knownPrices[k] && !isLocalRef(k, s));
  const prices = structuredClone(s.prices);
  const priceRows = h('div', { class: 'stack' });
  for (const k of unknown) {
    const p = prices[k] ?? { in: 0, out: 0 };
    const inp = h('input', { type: 'number', min: 0, max: 1000, step: 0.01, value: p.in, 'aria-label': `Prix d’entrée de ${k}` });
    const out = h('input', { type: 'number', min: 0, max: 1000, step: 0.01, value: p.out, 'aria-label': `Prix de sortie de ${k}` });
    const upd = () => (prices[k] = { in: Number(inp.value) || 0, out: Number(out.value) || 0 });
    inp.addEventListener('input', upd);
    out.addEventListener('input', upd);
    priceRows.append(h('div', { class: 'row' }, h('span', { class: 'small', style: { flex: '1 1 200px' } }, shortModel(k)), h('label', { class: 'tiny' }, 'entrée $/M', inp), h('label', { class: 'tiny' }, 'sortie $/M', out)));
  }

  const budget = h('input', { type: 'number', min: 10000, max: 20000000, step: 10000, value: s.budgetTokens, 'aria-label': 'Budget de jetons par recherche' });

  body.append(
    h('h3', {}, 'Équipe d’agents'),
    h('p', { class: 'tiny' }, 'Mélanger les fournisseurs rend la vérification plus indépendante : un lien trouvé par un modèle et confirmé par un autre vaut plus.'),
    grid,
    ...(unknown.length ? [h('div', {}, h('h3', {}, 'Prix à préciser (dollars US par million de jetons)'), priceRows)] : []),
    h('h3', {}, 'Budget'),
    h('label', { class: 'field' }, 'Arrêt automatique d’une recherche au-delà de ce nombre de jetons', budget),
    h(
      'div',
      { class: 'row', style: { marginTop: '14px' } },
      h('button', {
        type: 'button',
        class: 'btn primary',
        text: 'Enregistrer l’équipe',
        onclick: () => act(() => api.saveSettings({ team, prices, budgetTokens: Math.round(Number(budget.value)) || s.budgetTokens }), 'Réglages enregistrés.'),
      }),
    ),
    h('h3', {}, 'Sites masqués'),
    s.blockedDomains.length
      ? h('div', { class: 'chips' }, ...s.blockedDomains.map((d) => h('button', { type: 'button', class: 'chip', title: 'Retirer de la liste', text: `${d} ×`, onclick: () => act(() => api.unblock(d)) })))
      : h('p', { class: 'tiny' }, 'Aucun. Le bouton « Masquer » d’un lien ajoute son site ici.'),
  );
  root.append(body);
}

function isLocalRef(k: string, s: ServerState): boolean {
  const p = s.providers.find((x) => k.startsWith(`${x.id}:`));
  return !!p && (p.id === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)/.test(p.baseUrl));
}

function providerCard(p: ProviderState): HTMLElement {
  const status = p.ready
    ? h('span', { class: 'status ok' }, `Prêt · ${p.models.length} modèle(s)`)
    : p.error
      ? h('span', { class: 'status err' }, p.error)
      : h('span', { class: 'status tiny' }, p.needsKey && !p.hasKey && !p.localAuth ? 'Pas de clé' : 'Non vérifié');
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: p.keyHint ?? 'Clé API', 'aria-label': `Clé de ${p.label}` });
  const url = p.editableUrl ? h('input', { type: 'url', value: p.baseUrl, 'aria-label': `Adresse de ${p.label}` }) : null;
  const local = p.id === 'anthropic' ? h('input', { type: 'checkbox', checked: p.localAuth }) : null;
  return h(
    'div',
    { class: 'provider' },
    h('div', { class: 'row' }, h('b', {}, p.label), h('span', { class: 'spacer' }), status),
    p.needsKey ? key : null,
    url,
    local ? h('label', { class: 'tiny row' }, local, 'Utiliser ma connexion locale (ant auth login) au lieu d’une clé') : null,
    p.keyHelp ? h('div', { class: 'tiny' }, /^https?:/.test(p.keyHelp) ? extLink(p.keyHelp, 'Où trouver une clé') : p.keyHelp) : null,
    h(
      'div',
      { class: 'row' },
      h('button', {
        type: 'button',
        class: 'btn small',
        text: 'Enregistrer et tester',
        onclick: () =>
          act(async () => {
            const body: { key?: string; baseUrl?: string; localAuth?: boolean } = {};
            if (key.value.trim()) body.key = key.value.trim();
            if (url) body.baseUrl = url.value.trim();
            if (local) body.localAuth = local.checked;
            if (Object.keys(body).length) await api.saveProvider(p.id, body);
            key.value = '';
            return api.testProvider(p.id);
          }),
      }),
      p.hasKey || p.localAuth ? h('button', { type: 'button', class: 'btn small danger', text: 'Retirer', onclick: () => act(() => api.removeProvider(p.id), `${p.label} retiré.`) }) : null,
    ),
  );
}
