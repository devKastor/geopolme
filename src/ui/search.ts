import { ACTOR_TYPES, CATEGORIES, CATEGORY_IDS, type Category } from '../../shared/catalog';
import type { Plan } from '../../shared/types';
import { api, type PlanResponse } from '../api';
import { app, invalidate, onRender } from '../app';
import { byId, clear, h, toast } from '../dom';
import { countryName, plural, shortModel, tokens, usd } from '../format';
import { countByStatus } from '../model';
import { clearRun, isReplaying, skipReplay, startLive, stopLive } from '../runs';

const EXAMPLES = [
  'Semi-conducteurs : ASML et ses liens dans le monde',
  'Les terres rares entre la Chine et le reste du monde',
  'Le gaz naturel liquéfié du Qatar',
  'Le lithium en Amérique du Sud',
  'Les câbles sous-marins de l’Atlantique',
];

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
  if (!s) return { ok: false, message: 'Connexion au serveur local…' };
  const ready = new Set(s.providers.filter((p) => p.ready).map((p) => p.id));
  if (ready.size === 0) return { ok: false, message: 'Aucune IA branchée. Ajoutez une clé, ou un modèle local (Ollama), dans les réglages.' };
  if (!s.team.chef) return { ok: false, message: 'Choisissez le modèle du chef d’équipe dans les réglages.' };
  if (!ready.has(s.team.chef.provider)) return { ok: false, message: `Le fournisseur du chef (${s.team.chef.provider}) n’est pas prêt.` };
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
    placeholder: 'Un sujet, une entreprise, un conflit, une ressource…',
    'aria-label': 'Sujet à cartographier',
    oninput: (e: Event) => {
      question = (e.target as HTMLTextAreaElement).value;
    },
  });
  ta.value = question;
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit();
  });

  const cats = h('div', { class: 'chips', role: 'group', 'aria-label': 'Catégories (facultatif)' });
  for (const id of CATEGORY_IDS) {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(categories.has(id)), text: CATEGORIES[id] });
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

  const submit = h('button', { type: 'submit', class: 'btn primary', text: 'Préparer la recherche', disabled: !ready.ok });
  const form = h(
    'form',
    { class: 'stack', onsubmit: (e: Event) => (e.preventDefault(), makePlan()) },
    h('label', { class: 'field', for: 'q' }, 'Que voulez-vous comprendre ?'),
    ta,
    h('div', { class: 'tiny' }, 'Catégories (facultatif)'),
    cats,
    h('div', { class: 'row' }, submit, h('span', { class: 'spacer' }), app.server?.hasDemo ? h('button', { type: 'button', class: 'btn', text: 'Voir la démo', onclick: () => document.dispatchEvent(new CustomEvent('geopolme:demo')) }) : null),
  );
  return h(
    'div',
    { class: 'stack' },
    form,
    ready.ok ? null : h('div', { class: 'notice' }, ready.message, ' ', h('button', { type: 'button', class: 'linklike', text: 'Ouvrir les réglages', onclick: openSettings })),
    h('h3', {}, 'Exemples'),
    examples,
  );
}

async function makePlan(): Promise<void> {
  const q = question.trim();
  if (q.length < 3) return toast('Écrivez un sujet d’au moins 3 caractères.', true);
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
    h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, 'Le chef d’équipe lit la question…')),
    h('p', { class: 'muted small' }, `« ${question.trim()} »`),
    chef ? h('div', { class: 'tiny' }, shortModel(`${chef.provider}:${chef.model}`)) : null,
    h('p', { class: 'tiny' }, 'Il choisit l’acteur visé, découpe le sujet en angles et suggère combien d’agents envoyer. Un modèle local peut prendre une ou deux minutes.'),
    h('div', {}, h('button', { type: 'button', class: 'btn small', text: 'Annuler', onclick: () => step.kind === 'planning' && step.abort.abort() })),
  );
}

// ---------- Plan ----------

function estimateLine(res: PlanResponse, n: number): HTMLElement {
  const e = res.estimates[n - 1];
  if (!e) return h('span');
  const tok = `≈ ${tokens(e.tokensIn + e.tokensOut)} jetons`;
  if (e.free) return h('span', {}, tok, ' · ', h('b', {}, 'gratuit (modèles locaux)'));
  if (e.costUsd === null) return h('span', {}, tok, ' · prix inconnu pour ', e.missingPrices.map(shortModel).join(', '));
  return h('span', {}, tok, ' · ', h('b', {}, `≈ ${usd(e.costUsd)}`), ' sur vos comptes');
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

  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Nombre d’agents chercheurs' });
  for (let n = 1; n <= 5; n++) {
    const b = h('button', {
      type: 'button',
      role: 'radio',
      'aria-checked': String(n === current),
      'aria-pressed': String(n === current),
      class: n === plan.suggestedAgents ? 'suggested' : '',
      title: n === plan.suggestedAgents ? 'Suggéré par le chef' : '',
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
    h('div', { class: 'kicker' }, 'Plan du chef d’équipe'),
    h('p', { class: 'small', style: { margin: 0, lineHeight: '1.5' } }, plan.interpretation),
    focus
      ? h('div', { class: 'row' }, h('span', { class: 'pill' }, 'Point de départ : ', h('b', {}, focus.name)), h('span', { class: 'tiny' }, `${ACTOR_TYPES[focus.type]} · ${countryName(focus.country)}`))
      : h('div', { class: 'tiny' }, 'Pas d’acteur unique : les traits partiront de plusieurs points.'),
    plan.privatePerson
      ? h('div', { class: 'notice' }, 'Cette question vise une personne privée. GeopolMe ne trace pas les liens de particuliers : reformulez autour d’une organisation, d’un État ou d’une personne publique.')
      : null,
    h('h3', {}, 'Angles de recherche'),
    angles,
    h('h3', {}, 'Agents chercheurs'),
    h('div', { class: 'row' }, seg, h('span', { class: 'tiny' }, h('span', { style: { color: 'var(--officiel)' } }, '●'), ` suggéré : ${plan.suggestedAgents}`)),
    plan.rationale ? h('div', { class: 'tiny' }, plan.rationale) : null,
    est,
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'btn primary', text: 'Lancer', disabled: plan.privatePerson, onclick: () => launch(plan) }),
      h('button', { type: 'button', class: 'btn', text: 'Modifier', onclick: () => ((step = { kind: 'form' }), render()) }),
    ),
    h('div', { class: 'tiny' }, 'Chaque agent lit ses propres documents. Un vérificateur relit chaque lien avant qu’il prenne sa couleur.'),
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
    ? h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, 'Recherche en cours'))
    : replaying
      ? h('div', { class: 'row' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('b', {}, 'Relecture de la recherche'))
      : h('b', {}, r.status === 'fini' ? 'Recherche terminée' : r.status === 'arrete' ? 'Recherche arrêtée' : r.status === 'erreur' ? 'Erreur' : 'Recherche');
  const counts = h(
    'div',
    { class: 'row small muted' },
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.confirmee), ' confirmés'),
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.mention), ' mentions'),
    n.proposee ? h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.proposee), ' en vérification') : null,
    h('span', {}, h('b', { style: { color: 'var(--text)' } }, n.rejetee), ' écartés'),
  );
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'kicker' }, r.demo ? 'Démo enregistrée' : 'Sujet'),
    h('div', { class: 'headline', style: { fontSize: '16px' } }, r.question),
    r.demo ? h('div', { class: 'notice info' }, r.demo.note) : null,
    status,
    counts,
    r.status === 'erreur' && r.message ? h('div', { class: 'notice' }, r.message) : null,
    h(
      'div',
      { class: 'row' },
      live ? h('button', { type: 'button', class: 'btn danger small', text: 'Arrêter', onclick: stopLive }) : null,
      replaying ? h('button', { type: 'button', class: 'btn small', text: 'Tout afficher', onclick: skipReplay }) : null,
      !live
        ? h('button', {
            type: 'button',
            class: 'btn small',
            text: 'Nouvelle recherche',
            onclick: () => {
              clearRun();
              invalidate('run');
            },
          })
        : null,
    ),
    h('div', { class: 'tiny' }, plural(r.sources.length, 'document lu', 'documents lus'), ' · ', plural(r.actors.length, 'acteur', 'acteurs')),
  );
}
