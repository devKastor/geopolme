import type { Ledger, ModelUsage } from '../../shared/types';
import { sumLedger, total } from '../../shared/usage';
import { api } from '../api';
import { app } from '../app';
import { clear, h } from '../dom';
import { shortModel, tokens, usd } from '../format';

// Consommation : jetons et coût par modèle, pour cette recherche et sur une période.

type Period = 'jour' | '7' | '30' | 'tout';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'jour', label: 'Aujourd’hui' },
  { id: '7', label: '7 jours' },
  { id: '30', label: '30 jours' },
  { id: 'tout', label: 'Tout' },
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
  if (c === null) return 'prix inconnu';
  if (c === 0) return 'gratuit';
  return c < 0.01 ? `${c.toLocaleString('fr-CA', { maximumSignificantDigits: 2 })} $ US` : usd(c);
}

export function usageTable(rows: Record<string, ModelUsage>): HTMLElement {
  const list = Object.entries(rows).sort((a, b) => (b[1].costUsd ?? Infinity) - (a[1].costUsd ?? Infinity) || b[1].input + b[1].output - (a[1].input + a[1].output));
  if (!list.length) return h('p', { class: 'muted small' }, 'Aucun appel à un modèle sur cette période.');
  const t = total(list.map(([, u]) => u));
  const row = (name: string, u: ModelUsage, strong = false) =>
    h(
      'tr',
      strong ? { class: 'total' } : {},
      h('td', {}, strong ? h('b', {}, name) : name),
      h('td', { class: 'num' }, u.calls.toLocaleString('fr-CA')),
      h('td', { class: 'num' }, tokens(u.input)),
      h('td', { class: 'num' }, tokens(u.output)),
      h('td', { class: 'num' }, costText(u.costUsd)),
    );
  return h(
    'table',
    { class: 'usage' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Modèle'), h('th', { class: 'num' }, 'Appels'), h('th', { class: 'num' }, 'Lus'), h('th', { class: 'num' }, 'Écrits'), h('th', { class: 'num' }, 'Coût'))),
    h('tbody', {}, ...list.map(([m, u]) => row(shortModel(m), u)), list.length > 1 ? row('Total', t, true) : null),
  );
}

export function usageView(): HTMLElement {
  const root = h('div', {});
  const run = app.run;
  root.append(h('h2', {}, 'Consommation'));
  if (run?.usage.byModel && Object.keys(run.usage.byModel).length) {
    root.append(h('h3', {}, 'Cette recherche'), usageTable(run.usage.byModel));
  }
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Période' });
  const box = h('div', {}, h('p', { class: 'muted small' }, 'Chargement…'));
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
  root.append(h('h3', {}, 'Sur cet ordinateur'), chips, box);
  root.append(
    h(
      'p',
      { class: 'tiny', style: { marginTop: '12px' } },
      'Compté à partir des jetons que chaque fournisseur déclare, au prix public ou à celui de vos réglages. Votre facture fait foi. Le registre reste sur cet ordinateur et ne garde que des nombres.',
    ),
  );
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
      box.append(h('p', { class: 'muted small' }, `Registre illisible : ${err instanceof Error ? err.message : String(err)}`));
    });
  return root;
}
