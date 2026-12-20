import type { AgentInfo } from '../../shared/types';
import { app, onRender } from '../app';
import { byId, clear, h } from '../dom';
import { shortModel, tokens, usd } from '../format';
import { costText } from './usage';

const ROLE_BADGE: Record<AgentInfo['role'], (a: AgentInfo) => string> = {
  chef: () => 'C',
  chercheur: (a) => a.id.replace(/^c/, ''),
  verificateur: () => 'V',
  contradicteur: () => '×',
};

let journalOpen = false;

export function initAgents(): void {
  onRender((why) => {
    if (why.has('run')) render();
  });
}

function card(a: AgentInfo): HTMLElement {
  const stats: (HTMLElement | null)[] =
    a.role === 'chercheur'
      ? [stat(a.docs, 'docs'), stat(a.proposed, 'proposés'), stat(a.confirmed, 'confirmés')]
      : a.role === 'verificateur'
        ? [stat(a.confirmed, 'confirmés'), stat(a.rejected, 'écartés')]
        : a.role === 'contradicteur'
          ? [stat(a.proposed, 'contradictions')]
          : [];
  return h(
    'div',
    { class: `agent ${a.state}` },
    h('div', { class: 'badge', 'aria-hidden': 'true' }, ROLE_BADGE[a.role](a)),
    h(
      'div',
      {},
      h('div', { class: 'title' }, a.title),
      h('div', { class: 'model' }, shortModel(a.model)),
      h('div', { class: 'activity' }, a.state === 'erreur' ? `Erreur : ${a.activity}` : a.activity),
      stats.length ? h('div', { class: 'stats' }, ...stats) : null,
    ),
  );
}

function stat(n: number, label: string): HTMLElement {
  return h('span', {}, h('b', {}, n), ` ${label}`);
}

function render(): void {
  const root = byId('agents');
  clear(root);
  const r = app.run;
  if (!r || r.agents.length === 0) return;
  const u = r.usage;
  const cost = u.costUsd === null ? 'coût inconnu' : u.costUsd === 0 ? 'gratuit' : usd(u.costUsd);
  root.append(
    h('h3', {}, 'Équipe'),
    h('div', { class: 'agents', 'aria-live': 'off' }, ...r.agents.map(card)),
    h('div', { class: 'tiny', style: { marginTop: '10px' } }, `${tokens(u.input)} jetons lus · ${tokens(u.output)} écrits · ${cost}`),
  );
  const models = Object.entries(u.byModel ?? {});
  if (models.length > 1) {
    root.append(h('ul', { class: 'by-model tiny' }, ...models.map(([m, x]) => h('li', {}, h('span', {}, shortModel(m)), ` ${tokens(x.input + x.output)} jetons · ${costText(x.costUsd)}`))));
  }
  if (r.logs.length) {
    const det = h('details', { class: 'journal', style: { marginTop: '10px' } });
    det.open = journalOpen;
    det.addEventListener('toggle', () => (journalOpen = det.open));
    det.append(h('summary', { class: 'tiny', style: { cursor: 'pointer' } }, `Journal (${r.logs.length})`));
    const list = h('ol', { class: 'log' });
    for (const l of r.logs.slice(-60).reverse()) list.append(h('li', { class: l.warn ? 'warn' : '' }, h('span', { class: 't' }, `${Math.round(l.t / 1000)} s`), l.message));
    det.append(list);
    root.append(det);
  }
}
