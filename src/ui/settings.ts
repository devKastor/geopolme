import type { ModelRef } from '../../shared/types';
import { api, WEB, type ProviderState, type ServerState, type Team } from '../api';
import { app, invalidate } from '../app';
import { byId, clear, extLink, h, toast } from '../dom';
import { shortModel } from '../format';
import { t } from '../i18n';

const label = (p: ProviderState) => (p.id === 'ollama' ? t('prov.ollama') : p.id === 'compatible' ? t('prov.compatible') : p.label);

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
    h('div', { class: 'row' }, h('h2', { style: { margin: 0, fontSize: '18px' } }, t('settings')), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn small', text: t('close'), onclick: () => dialog().close() })),
    h('p', { class: 'tiny' }, t(WEB ? 'set.keysWeb' : 'set.keys')),
    h('h3', {}, t('set.providers')),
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
  grid.append(h('span', { class: 'lbl' }, t('role.chef')), pick(team.chef, (r) => (team.chef = r), '—'));
  for (let i = 0; i < 5; i++) {
    grid.append(
      h('span', { class: 'lbl' }, `${t('role.chercheur')} ${i + 1}`),
      pick(team.chercheurs[i] ?? null, (r) => {
        const list = [...team.chercheurs];
        if (r) list[i] = r;
        else list.splice(i, 1);
        team.chercheurs = list.filter(Boolean);
        render();
      }, i === 0 ? t('set.likeChef') : t('set.like1')),
    );
  }
  grid.append(h('span', { class: 'lbl' }, t('role.verificateur')), pick(team.verificateur, (r) => (team.verificateur = r), t('set.likeChef')));
  grid.append(h('span', { class: 'lbl' }, t('role.contradicteur')), pick(team.contradicteur, (r) => (team.contradicteur = r), '—'));

  // Prix manquants
  const used = [team.chef, ...team.chercheurs, team.verificateur, team.contradicteur].filter((r): r is ModelRef => !!r);
  const unknown = [...new Set(used.map(refKey))].filter((k) => !s.knownPrices[k] && !isLocalRef(k, s));
  const prices = structuredClone(s.prices);
  const priceRows = h('div', { class: 'stack' });
  for (const k of unknown) {
    const p = prices[k] ?? { in: 0, out: 0 };
    const inp = h('input', { type: 'number', min: 0, max: 1000, step: 0.01, value: p.in, 'aria-label': `${t('set.in')} ${k}` });
    const out = h('input', { type: 'number', min: 0, max: 1000, step: 0.01, value: p.out, 'aria-label': `${t('set.out')} ${k}` });
    const upd = () => (prices[k] = { in: Number(inp.value) || 0, out: Number(out.value) || 0 });
    inp.addEventListener('input', upd);
    out.addEventListener('input', upd);
    priceRows.append(h('div', { class: 'row' }, h('span', { class: 'small', style: { flex: '1 1 200px' } }, shortModel(k)), h('label', { class: 'tiny' }, t('set.in'), inp), h('label', { class: 'tiny' }, t('set.out'), out)));
  }

  const budget = h('input', { type: 'number', min: 10000, max: 20000000, step: 10000, value: s.budgetTokens, 'aria-label': t('set.budget') });

  body.append(
    h('h3', {}, t('set.team')),
    grid,
    ...(unknown.length ? [h('div', {}, h('h3', {}, t('set.prices')), priceRows)] : []),
    h('label', { class: 'field' }, t('set.budget'), budget),
    h(
      'div',
      { class: 'row', style: { marginTop: '14px' } },
      h('button', {
        type: 'button',
        class: 'btn primary',
        text: t('save'),
        onclick: () => act(() => api.saveSettings({ team, prices, budgetTokens: Math.round(Number(budget.value)) || s.budgetTokens }), t('saved')),
      }),
    ),
    h('h3', {}, t('set.blocked')),
    s.blockedDomains.length
      ? h('div', { class: 'chips' }, ...s.blockedDomains.map((d) => h('button', { type: 'button', class: 'chip', title: t('remove'), text: `${d} ×`, onclick: () => act(() => api.unblock(d)) })))
      : h('p', { class: 'tiny' }, '—'),
  );
  root.append(body);
}

function isLocalRef(k: string, s: ServerState): boolean {
  const p = s.providers.find((x) => k.startsWith(`${x.id}:`));
  return !!p && (p.id === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)/.test(p.baseUrl));
}

function providerCard(p: ProviderState): HTMLElement {
  const status = p.ready
    ? h('span', { class: 'status ok' }, t('prov.ready', { n: p.models.length }))
    : p.error
      ? h('span', { class: 'status err' }, p.error)
      : h('span', { class: 'status tiny' }, p.needsKey && !p.hasKey && !p.localAuth ? t('prov.noKey') : t('prov.unchecked'));
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: p.keyHint ?? t('prov.key'), 'aria-label': `${t('prov.key')} ${label(p)}` });
  const url = p.editableUrl ? h('input', { type: 'url', value: p.baseUrl, 'aria-label': `URL ${label(p)}` }) : null;
  const local = p.id === 'anthropic' ? h('input', { type: 'checkbox', checked: p.localAuth }) : null;
  return h(
    'div',
    { class: 'provider' },
    h('div', { class: 'row' }, h('b', {}, label(p)), h('span', { class: 'spacer' }), status),
    p.needsKey ? key : null,
    url,
    local ? h('label', { class: 'tiny row' }, local, t('prov.local')) : null,
    p.keyHelp ? h('div', { class: 'tiny' }, /^https?:/.test(p.keyHelp) ? extLink(p.keyHelp, t('prov.where')) : p.keyHelp) : null,
    h(
      'div',
      { class: 'row' },
      h('button', {
        type: 'button',
        class: 'btn small',
        text: t('prov.test'),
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
      p.hasKey || p.localAuth ? h('button', { type: 'button', class: 'btn small danger', text: t('remove'), onclick: () => act(() => api.removeProvider(p.id)) }) : null,
    ),
  );
}
