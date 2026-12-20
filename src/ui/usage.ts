import type { Ledger, ModelUsage } from '../../shared/types';
import { sumLedger, total } from '../../shared/usage';
import { api } from '../api';
import { app } from '../app';
import { clear, h } from '../dom';
import { shortModel, tokens, usd } from '../format';
import { locale, t } from '../i18n';

// Consommation : jetons et coût par modèle, pour cette recherche et sur une période.

type Period = 'jour' | '7' | '30' | 'tout';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'jour', label: t('use.today') },
  { id: '7', label: t('use.days', { n: 7 }) },
  { id: '30', label: t('use.days', { n: 30 }) },
  { id: 'tout', label: t('all') },
];
let period: Period = '30';
let cache: { at: number; p: Promise<Ledger> } | null = null;

function since(p: Period): string | null {
  if (p === 'tout') return null;
  const d = new Date();
  if (p !== 'jour') d.setDate(d.getDate() - (Number(p) - 1));
  return d.toISOString().slice(0, 10);
}

export function costText(c: number | null): string {
  if (c === null) return t('use.noPrice');
  if (c === 0) return t('use.free');
  return c < 0.01 ? usd(Number(c.toPrecision(2))) : usd(c);
}

export function usageTable(rows: Record<string, ModelUsage>): HTMLElement {
  const list = Object.entries(rows).sort((a, b) => (b[1].costUsd ?? Infinity) - (a[1].costUsd ?? Infinity) || b[1].input + b[1].output - (a[1].input + a[1].output));
  if (!list.length) return h('p', { class: 'muted small' }, t('none'));
  const sum = total(list.map(([, u]) => u));
  const row = (name: string, u: ModelUsage, strong = false) =>
    h(
      'tr',
      strong ? { class: 'total' } : {},
      h('td', {}, strong ? h('b', {}, name) : name),
      h('td', { class: 'num' }, u.calls.toLocaleString(locale)),
      h('td', { class: 'num' }, tokens(u.input)),
      h('td', { class: 'num' }, tokens(u.output)),
      h('td', { class: 'num' }, costText(u.costUsd)),
    );
  return h(
    'table',
    { class: 'usage' },
    h('thead', {}, h('tr', {}, h('th', {}, t('use.model')), h('th', { class: 'num' }, t('use.calls')), h('th', { class: 'num' }, t('use.in')), h('th', { class: 'num' }, t('use.out')), h('th', { class: 'num' }, t('use.cost')))),
    h('tbody', {}, ...list.map(([m, u]) => row(shortModel(m), u)), list.length > 1 ? row('Total', sum, true) : null),
  );
}

export function usageView(): HTMLElement {
  const root = h('div', {});
  const run = app.run;
  root.append(h('h2', {}, t('usage')));
  if (run?.usage.byModel && Object.keys(run.usage.byModel).length) {
    root.append(h('h3', {}, t('use.run')), usageTable(run.usage.byModel));
  }
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('period') });
  const box = h('div', {}, h('p', { class: 'muted small' }, '…'));
  let ledger: Ledger | null = null;
  const draw = () => {
    clear(chips);
    for (const p of PERIODS) {
      chips.append(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(p.id === period), text: p.label, onclick: () => ((period = p.id), draw()) }));
    }
    if (ledger) {
      clear(box);
      box.append(usageTable(sumLedger(ledger, since(period))));
    }
  };
  root.append(h('h3', {}, t('use.all')), chips, box);
  draw();
  // Relu au plus toutes les 3 secondes : en direct, le panneau se redessine souvent.
  if (!cache || Date.now() - cache.at > 3000) cache = { at: Date.now(), p: api.usage() };
  cache.p
    .then((l) => {
      ledger = l;
      draw();
    })
    .catch((err: unknown) => {
      clear(box);
      box.append(h('p', { class: 'muted small' }, err instanceof Error ? err.message : String(err)));
    });
  return root;
}
