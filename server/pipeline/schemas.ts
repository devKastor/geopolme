import { z } from 'zod';
import { ACTOR_TYPE_IDS, RELATION_IDS, type ActorType, type RelationId } from '../../shared/catalog';

// Schémas stricts : ils guident la sortie des modèles. La lecture, elle, est tolérante (coerce*).

const ActorOut = z.object({
  name: z.string().describe('nom court usuel, ex. « TSMC »'),
  mention: z.string().describe('le nom exactement tel qu’il apparaît dans le document'),
  type: z.enum(ACTOR_TYPE_IDS),
  country: z.string().describe('code ISO 3166-1 alpha-2 du siège, ex. NL'),
});

const LinkOut = z.object({
  a: ActorOut,
  b: ActorOut,
  relation: z.enum(RELATION_IDS),
  label: z.string().describe('courte expression dans la langue demandée, ex. « fournit des machines EUV à »'),
  quote: z.string().describe('une ou deux phrases copiées mot pour mot du document, dans sa langue'),
  date: z.string().nullable().describe('année ou date du fait, ex. « 2023 », sinon null'),
  summary: z.string().describe('une phrase dans la langue demandée qui résume le lien'),
  quoteTr: z.string().nullable().describe('traduction de l’extrait dans la langue demandée s’il est dans une autre langue, sinon null'),
});

export const ExtractionOut = z.object({ links: z.array(LinkOut) });

export const VerdictOut = z.object({
  verdicts: z.array(
    z.object({
      id: z.string(),
      verdict: z.enum(['explicite', 'mention', 'non']),
      reason: z.string(),
    }),
  ),
});

export const ContradictionOut = z.object({
  items: z.array(z.object({ id: z.string(), quote: z.string(), explanation: z.string() })),
});

export const PlanOut = z.object({
  interpretation: z.string(),
  privatePerson: z.boolean().describe('vrai si la question vise une personne privée'),
  focus: z.object({ name: z.string(), type: z.enum(ACTOR_TYPE_IDS), country: z.string() }),
  suggestedAgents: z.number(),
  rationale: z.string(),
  angles: z.array(
    z.object({
      title: z.string(),
      goal: z.string(),
      queries: z.array(z.string()),
      wikipedia: z.array(z.object({ lang: z.string(), title: z.string() })),
    }),
  ),
  marketQueries: z.array(z.string()),
  keywords: z.array(z.string()),
});

// ---------- Lecture tolérante (petits modèles locaux compris) ----------

const RELATION_SYNONYMS: Record<string, RelationId> = {
  supplies: 'fournit', supplier: 'fournit', sells: 'fournit', fournisseur: 'fournit', vend: 'fournit', livre: 'fournit',
  invests: 'investit', investissement: 'investit', investment: 'investit',
  owns: 'detient', subsidiary: 'detient', filiale: 'detient', possede: 'detient', acquisition: 'detient', acquires: 'detient',
  partner: 'partenariat', partnership: 'partenariat', partenaire: 'partenariat', cooperation: 'partenariat', 'joint venture': 'partenariat',
  agreement: 'accord', treaty: 'accord', deal: 'accord', traite: 'accord',
  sanctions: 'restreint', sanction: 'restreint', restricts: 'restreint', ban: 'restreint', 'export controls': 'restreint', restriction: 'restreint',
  supports: 'soutient', aid: 'soutient', aide: 'soutient', soutien: 'soutient',
  funds: 'finance', financement: 'finance', subsidy: 'finance', subvention: 'finance',
  sues: 'poursuit', lawsuit: 'poursuit', proces: 'poursuit', enquete: 'poursuit', investigation: 'poursuit',
  war: 'conflit', conflict: 'conflit', guerre: 'conflit', dispute: 'conflit',
  ally: 'alliance', allie: 'alliance', alliance: 'alliance',
  competitor: 'concurrence', concurrent: 'concurrence', competes: 'concurrence', rival: 'concurrence',
};

const TYPE_SYNONYMS: Record<string, ActorType> = {
  state: 'etat', country: 'etat', pays: 'etat', gouvernement: 'etat', government: 'etat', nation: 'etat',
  company: 'entreprise', firm: 'entreprise', corporation: 'entreprise', societe: 'entreprise', business: 'entreprise',
  agency: 'institution', ministry: 'institution', ministere: 'institution', regulator: 'institution', court: 'institution', tribunal: 'institution',
  organization: 'organisation', organisation: 'organisation', ngo: 'organisation', ong: 'organisation', group: 'organisation', groupe: 'organisation',
  person: 'personne', people: 'personne', individu: 'personne',
};

function plain(s: unknown): string {
  return String(s ?? '').trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

export function coerceRelation(raw: unknown): RelationId {
  const r = plain(raw);
  if ((RELATION_IDS as readonly string[]).includes(r)) return r as RelationId;
  for (const [k, v] of Object.entries(RELATION_SYNONYMS)) if (r.includes(k)) return v;
  return 'autre';
}

export function coerceType(raw: unknown): ActorType {
  const t = plain(raw);
  if ((ACTOR_TYPE_IDS as readonly string[]).includes(t)) return t as ActorType;
  for (const [k, v] of Object.entries(TYPE_SYNONYMS)) if (t.includes(k)) return v;
  return 'organisation';
}

export interface RawActor {
  name: string;
  mention: string;
  type: ActorType;
  country: string;
}

export interface RawLink {
  a: RawActor;
  b: RawActor;
  relation: RelationId;
  label: string;
  quote: string;
  date: string | null;
  summary: string;
  quoteTr: string | null;
}

function str(v: unknown, max = 600): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '';
}

function coerceActor(raw: unknown): RawActor | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = str(o.name ?? o.nom, 120);
  const mention = str(o.mention ?? o.nom_dans_le_texte ?? o.name, 160) || name;
  if (!name) return null;
  return { name, mention, type: coerceType(o.type), country: str(o.country ?? o.pays, 60) };
}

export function coerceLink(raw: unknown): RawLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const a = coerceActor(o.a);
  const b = coerceActor(o.b);
  const quote = str(o.quote ?? o.extrait, 900);
  if (!a || !b || !quote) return null;
  const date = str(o.date, 20);
  return {
    a,
    b,
    relation: coerceRelation(o.relation),
    label: str(o.label ?? o.libelle, 120),
    quote,
    date: date && date.toLowerCase() !== 'null' ? date : null,
    summary: str(o.summary ?? o.resume, 400),
    quoteTr: str(o.quoteTr, 900) || null,
  };
}

export function listOf(data: unknown, key: string): unknown[] {
  if (Array.isArray(data)) return data;
  const v = (data as Record<string, unknown> | null)?.[key];
  return Array.isArray(v) ? v : [];
}
