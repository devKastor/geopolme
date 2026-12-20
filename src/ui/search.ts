import { CATEGORY_IDS, type Category } from '../../shared/catalog';
import { catName, lang, t, typeName } from '../i18n';
import type { Plan } from '../../shared/types';
import { api, type PlanResponse } from '../api';
import { app, invalidate, onRender } from '../app';
import { byId, clear, h, toast } from '../dom';
import { countryName, shortModel, tokens, usd } from '../format';
import { countByStatus } from '../model';
import { clearRun, isReplaying, skipReplay, startLive, stopLive } from '../runs';

const EXAMPLES = {
  fr: ['Semi-conducteurs : ASML et ses liens dans le monde', 'Les terres rares entre la Chine et le reste du monde', 'Le détroit d’Ormuz', 'La Seconde Guerre mondiale', 'Les câbles sous-marins de l’Atlantique'],
  en: ['Semiconductors: ASML and its links worldwide', 'Rare earths between China and the rest of the world', 'The Strait of Hormuz', 'World War II', 'Atlantic undersea cables'],
}[lang];

type Step =
  | { kind: 'form' }
  | { kind: 'planning'; abort: AbortController }
  | { kind: 'plan'; res: PlanResponse; agents: number };

let step: Step = { kind: 'form' };
let question = '';
const categories = new Set<Category>();
let openSettings: () => void = () => {};

export function initSearch(opts: { openSettings: () => void }): void {
  openSettings = opts.openSettings;
  onRender((why) => {
    if (why.has('run') || why.has('server')) render();
  });
  render();
}

function teamReady(): { ok: boolean; message: string } {
  const s = app.server;
  if (!s) return { ok: false, message: '…' };
  const ready = new Set(s.providers.filter((p) => p.ready).map((p) => p.id));
  if (ready.size === 0) return { ok: false, message: t('ready.noAi') };
  if (!s.team.chef) return { ok: false, message: t('ready.noChef') };
  if (!ready.has(s.team.chef.provider)) return { ok: false, message: t('ready.chefDown', { x: s.team.chef.provider }) };
  return { ok: true, message: '' };
}

function render(): void {
  const root = byId('search');
  clear(root);
  const r = app.run;
  if (r && (app.mode === 'live' || app.mode === 'replay' || app.mode === 'static')) return root.append(runView());
  if (step.kind === 'planning') return root.append(planningView());
  if (step.kind === 'plan') return root.append(planView(step.res));
  root.append(formView());
}

// ---------- Formulaire ----------

function formView(): HTMLElement {
  const ready = teamReady();
  const ta = h('textarea', {
    id: 'q',
    rows: 3,
    maxlength: 400,
    placeholder: t('search.ph'),
    'aria-label': t('search.label'),
    oninput: (e: Event) => {
      question = (e.target as HTMLTextAreaElement).value;
    },
  });
  ta.value = question;
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit();
  });

  const cats = h('div', { class: 'chips', role: 'group', 'aria-label': t('search.cats') });
  for (const id of CATEGORY_IDS) {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(categories.has(id)), text: catName(id) });
    b.addEventListener('click', () => {
      if (categories.has(id)) categories.delete(id);
      else categories.add(id);
      b.setAttribute('aria-pressed', String(categories.has(id)));
    });
    cats.append(b);
  }

  const examples = h('div', { class: 'chips' });
  for (const ex of EXAMPLES) {
    examples.append(
      h('button', {
        type: 'button',
        class: 'chip example',
        text: ex,
        onclick: () => {
          question = ex;
          ta.value = ex;
          ta.focus();
        },
      }),
    );
  }

  const submit = h('button', { type: 'submit', class: 'btn primary', text: t('search.go'), disabled: !ready.ok });
  const form = h(
    'form',
    { class: 'stack', onsubmit: (e: Event) => (e.preventDefault(), makePlan()) },
    h('label', { class: 'field', for: 'q' }, t('search.label')),
    ta,
    cats,
    h('div', { class: 'row' }, submit, h('span', { class: 'spacer' }), app.server?.hasDemo ? h('button', { type: 'button', class: 'btn', text: t('demo'), onclick: () => document.dispatchEvent(new CustomEvent('geopolme:demo')) }) : null),
  );
  return h(
    'div',
    { class: 'stack' },
    form,
    ready.ok ? null : h('div', { class: 'notice' }, ready.message, ' ', h('button', { type: 'button', class: 'linklike', text: t('settings'), onclick: openSettings })),
    h('h3', {}, t('search.examples')),
    examples,
  );
}

async function makePlan(): Promise<void> {
  const q = question.trim();
  if (q.length < 3) return toast(t('search.short'), true);
  const abort = new AbortController();
  step = { kind: 'planning', abort };
  render();
  try {
    const res = await api.plan(q, [...categories], abort.signal);
    step = { kind: 'plan', res, agents: res.plan.suggestedAgents };
  } catch (err) {
    if (!abort.signal.aborted) toast((err as Error).message, true);
    step = { kind: 'form' };
  }
  render();
}

function planningView(): HTMLElement {
  const chef = app.server?.team.chef;
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, t('plan.wait'))),
    h('p', { class: 'muted small' }, t('q', { x: question.trim() })),
    chef ? h('div', { class: 'tiny' }, shortModel(`${chef.provider}:${chef.model}`)) : null,
    h('div', {}, h('button', { type: 'button', class: 'btn small', text: t('cancel'), onclick: () => step.kind === 'planning' && step.abort.abort() })),
  );
}

// ---------- Plan ----------

function estimateLine(res: PlanResponse, n: number): HTMLElement {
  const e = res.estimates[n - 1];
  if (!e) return h('span');
  const tok = t('est.tokens', { x: tokens(e.tokensIn + e.tokensOut) });
  if (e.free) return h('span', {}, tok, ' · ', h('b', {}, t('est.free')));
  if (e.costUsd === null) return h('span', {}, tok, ' · ', t('est.noPrice'), ' ', e.missingPrices.map(shortModel).join(', '));
  return h('span', {}, tok, ' · ', h('b', {}, `≈ ${usd(e.costUsd)}`));
}

function planView(res: PlanResponse): HTMLElement {
  const plan = res.plan;
  const current = step.kind === 'plan' ? step.agents : plan.suggestedAgents;
  const maxAgents = Math.max(1, Math.min(5, plan.angles.length));
  const est = h('div', { class: 'small muted' }, estimateLine(res, current));
  const angles = h('ol', { class: 'angles' });
  const paintAngles = (n: number) => {
    angles.querySelectorAll('li').forEach((li, i) => li.classList.toggle('off', i >= n));
  };
  for (const a of plan.angles) angles.append(h('li', {}, h('div', {}, h('b', {}, a.title), a.goal ? h('div', { class: 'tiny' }, a.goal) : null)));

  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('plan.agents') });
  for (let n = 1; n <= 5; n++) {
    const b = h('button', {
      type: 'button',
      role: 'radio',
      'aria-checked': String(n === current),
      'aria-pressed': String(n === current),
      class: n === plan.suggestedAgents ? 'suggested' : '',
      title: n === plan.suggestedAgents ? t('plan.suggested') : '',
      disabled: n > maxAgents,
      text: n,
    });
    b.addEventListener('click', () => {
      if (step.kind !== 'plan') return;
      step.agents = n;
      seg.querySelectorAll('button').forEach((x, i) => {
        x.setAttribute('aria-pressed', String(i + 1 === n));
        x.setAttribute('aria-checked', String(i + 1 === n));
      });
      clear(est);
      est.append(estimateLine(res, n));
      paintAngles(n);
    });
    seg.append(b);
  }
  paintAngles(current);

  const focus = plan.focus;
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'kicker' }, t('plan')),
    h('p', { class: 'small', style: { margin: 0, lineHeight: '1.5' } }, plan.interpretation),
    focus
      ? h('div', { class: 'row' }, h('span', { class: 'pill' }, h('b', {}, focus.name)), h('span', { class: 'tiny' }, `${typeName(focus.type)} · ${countryName(focus.country)}`))
      : null,
    plan.privatePerson
      ? h('div', { class: 'notice' }, t('plan.private'))
      : null,
    h('h3', {}, t('plan.angles')),
    angles,
    h('h3', {}, t('plan.agents')),
    h('div', { class: 'row' }, seg, h('span', { class: 'tiny' }, h('span', { style: { color: 'var(--officiel)' } }, '●'), ` ${t('plan.suggested')} : ${plan.suggestedAgents}`)),
    plan.rationale ? h('div', { class: 'tiny' }, plan.rationale) : null,
    est,
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'btn primary', text: t('plan.launch'), disabled: plan.privatePerson, onclick: () => launch(plan) }),
      h('button', { type: 'button', class: 'btn', text: t('plan.edit'), onclick: () => ((step = { kind: 'form' }), render()) }),
    ),
  );
}

async function launch(plan: Plan): Promise<void> {
  if (step.kind !== 'plan') return;
  const agentCount = step.agents;
  try {
    const { id } = await api.startRun({ question: question.trim(), categories: [...categories], plan, agentCount });
    step = { kind: 'form' };
    startLive(id, { id, question: question.trim(), categories: [...categories], createdAt: new Date().toISOString(), status: 'en_cours', plan });
  } catch (err) {
    toast((err as Error).message, true);
  }
}

// ---------- Recherche en cours ou terminée ----------

function runView(): HTMLElement {
  const r = app.run!;
  const n = countByStatus(r);
  const live = app.mode === 'live' && r.status === 'en_cours';
  const replaying = app.mode === 'replay' && isReplaying();
  const status = live
    ? h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, t('run.live')))
    : replaying
      ? h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, t('run.replay')))
      : h('b', {}, t(`run.${r.status}` as 'run.fini'));
  const counts = h(
    'div',
    { class: 'row small muted' },
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.confirmee), ' ', t('c.confirmee')),
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.mention), ' ', t('c.mention')),
    n.proposee ? h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.proposee), ' ', t('c.proposee')) : null,
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.rejetee), ' ', t('c.rejetee')),
  );
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'kicker' }, r.demo ? t('demo') : t('run.subject')),
    h('div', { class: 'headline', style: { fontSize: '16px' } }, r.question),
    r.demo ? h('div', { class: 'notice info' }, r.demo.note) : null,
    status,
    counts,
    r.status === 'erreur' && r.message ? h('div', { class: 'notice' }, r.message) : null,
    h(
      'div',
      { class: 'row' },
      live ? h('button', { type: 'button', class: 'btn danger small', text: t('run.stop'), onclick: stopLive }) : null,
      replaying ? h('button', { type: 'button', class: 'btn small', text: t('run.skip'), onclick: skipReplay }) : null,
      !live
        ? h('button', {
            type: 'button',
            class: 'btn small',
            text: t('run.new'),
            onclick: () => {
              clearRun();
              invalidate('run');
            },
          })
        : null,
    ),
    h('div', { class: 'tiny' }, t('n.doc', { n: r.sources.length }), ' · ', t('n.actor', { n: r.actors.length })),
  );
}
