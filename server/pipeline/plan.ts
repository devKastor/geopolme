import type { Category } from '../../shared/catalog';
import type { ModelRef, Plan, PlanAngle } from '../../shared/types';
import { refLabel } from '../config';
import { callJson, type TokenUsage } from '../llm';
import { validLang } from '../sources/wikipedia';
import { toCountryCode } from './entities';
import { PLAN_SYSTEM, planUser } from './prompts';
import { coerceType, listOf, PlanOut } from './schemas';

function strs(v: unknown, max: number, len = 80): string[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === 'string' ? x.trim().slice(0, len) : ''))
    .filter(Boolean)
    .slice(0, max);
}

export function coercePlan(data: unknown, question: string, model: string): Plan {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const f = (o.focus && typeof o.focus === 'object' ? o.focus : null) as Record<string, unknown> | null;
  let focus: Plan['focus'] = null;
  if (f && typeof f.name === 'string' && f.name.trim()) {
    const type = coerceType(f.type);
    const country = toCountryCode(String(f.country ?? ''), type === 'etat' ? f.name : undefined);
    if (country) focus = { name: f.name.trim().slice(0, 120), type, country };
  }
  const angles: PlanAngle[] = listOf(o, 'angles')
    .map((a) => {
      const x = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
      const wikipedia = (Array.isArray(x.wikipedia) ? x.wikipedia : [])
        .map((w) => {
          const y = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
          const lang = validLang(String(y.lang ?? ''));
          const title = typeof y.title === 'string' ? y.title.trim().slice(0, 200) : '';
          return lang && title ? { lang, title } : null;
        })
        .filter((w): w is { lang: string; title: string } => !!w)
        .slice(0, 3);
      return {
        title: typeof x.title === 'string' ? x.title.trim().slice(0, 90) : '',
        goal: typeof x.goal === 'string' ? x.goal.trim().slice(0, 300) : '',
        queries: strs(x.queries, 3),
        wikipedia,
      };
    })
    .filter((a) => a.title && (a.queries.length || a.wikipedia.length))
    .slice(0, 5);
  if (!angles.length) {
    angles.push({ title: 'Vue d’ensemble', goal: question, queries: [question.slice(0, 80)], wikipedia: [{ lang: 'en', title: question.slice(0, 120) }] });
  }
  const n = Math.round(Number(o.suggestedAgents));
  const keywords = strs(o.keywords, 16, 60);
  if (focus && !keywords.includes(focus.name)) keywords.unshift(focus.name);
  return {
    interpretation: typeof o.interpretation === 'string' && o.interpretation.trim() ? o.interpretation.trim().slice(0, 500) : question,
    privatePerson: o.privatePerson === true,
    focus,
    suggestedAgents: Math.min(Math.max(Number.isFinite(n) ? n : 3, 1), Math.min(5, angles.length)),
    rationale: typeof o.rationale === 'string' ? o.rationale.trim().slice(0, 300) : '',
    angles,
    marketQueries: strs(o.marketQueries, 3, 60),
    keywords,
    model,
  };
}

export async function makePlan(question: string, categories: Category[], chef: ModelRef): Promise<{ plan: Plan; usage: TokenUsage }> {
  const { data, usage } = await callJson(chef, { system: PLAN_SYSTEM, user: planUser(question, categories), schema: PlanOut, effort: 'medium' });
  return { plan: coercePlan(data, question, refLabel(chef)), usage };
}
