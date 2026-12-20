import type { ActorType, Category, Level, ProviderId, RelationId } from './catalog';

export type { ActorType, Category, Level, ProviderId, RelationId };

export interface ModelRef {
  provider: ProviderId;
  model: string;
}

export type SourceKind = 'officiel' | 'presse' | 'reference';
export type ClaimStatus = 'proposee' | 'confirmee' | 'mention' | 'rejetee';
export type AgentRole = 'chef' | 'chercheur' | 'verificateur' | 'contradicteur';
export type AgentState = 'attente' | 'actif' | 'fini' | 'erreur';
export type RunStatus = 'en_cours' | 'fini' | 'arrete' | 'erreur';

export interface Actor {
  id: string;
  name: string;
  type: ActorType;
  country: string; // ISO 3166-1 alpha-2 du siège
  aliases: string[];
  focus?: boolean;
  // Fiche tirée de Wikidata et Wikipédia ; null : cherchée, rien de sûr trouvé.
  info?: ActorInfo | null;
  // Pays et genre proposés par l'IA quand Wikidata en donne d'autres.
  modelCountry?: string;
  modelType?: ActorType;
}

export interface ActorInfo {
  qid: string;
  kind: ActorType; // genre d'acteur selon la description Wikidata
  label: string;
  description: string | null;
  extract: string | null;
  url: string | null; // article Wikipédia
  lang: string | null;
  country: string | null; // ISO alpha-2 selon Wikidata (P17)
  founded: string | null; // année (P571)
  place?: { name: string; lat: number; lon: number } | null; // siège (P159, coordonnées P625)
  website: string | null; // P856
}

export interface Source {
  id: string;
  url: string;
  domain: string;
  title: string;
  kind: SourceKind;
  via: 'wikipedia' | 'gdelt' | 'lien';
  archived?: boolean;
  lang?: string | null;
  date?: string | null;
}

export interface Verification {
  model: string;
  verdict: 'explicite' | 'mention' | 'non';
  reason: string;
  sameModel: boolean;
}

export interface Contradiction {
  quote: string;
  sourceId: string;
  explanation: string;
  model: string;
}

export interface Claim {
  id: string;
  a: string;
  b: string;
  relation: RelationId;
  label: string;
  quote: string;
  quoteTr?: string; // traduction de l'extrait dans la langue de la recherche
  summary: string;
  eventDate: string | null;
  sourceId: string;
  agentId: string;
  model: string;
  status: ClaimStatus;
  level: Level;
  officialBy?: 'organisme' | 'acteur';
  rejectReason?: string;
  verification?: Verification;
  contradictions: Contradiction[];
}

export interface AgentInfo {
  id: string;
  role: AgentRole;
  title: string;
  model: string;
  state: AgentState;
  activity: string;
  docs: number;
  proposed: number;
  confirmed: number;
  rejected: number;
}

export interface Market {
  id: string;
  question: string;
  url: string;
  probability: number | null;
  volume: number | null;
  endDate: string | null;
}

export interface PlanAngle {
  title: string;
  goal: string;
  queries: string[];
  wikipedia: { lang: string; title: string }[];
}

export interface Plan {
  interpretation: string;
  focus: { name: string; type: ActorType; country: string } | null;
  suggestedAgents: number;
  rationale: string;
  angles: PlanAngle[];
  marketQueries: string[];
  keywords: string[];
  privatePerson: boolean;
  model: string;
}

export interface Usage {
  input: number;
  output: number;
  costUsd: number | null;
  // Ventilation par modèle (« fournisseur:modèle ») ; absente des recherches plus anciennes.
  byModel?: Record<string, ModelUsage>;
}

export interface ModelUsage {
  calls: number;
  input: number;
  output: number;
  costUsd: number | null; // null : prix inconnu
}

export type Ledger = Record<string, Record<string, ModelUsage>>; // jour (AAAA-MM-JJ) → modèle → cumul

export interface RunMeta {
  id: string;
  question: string;
  categories: Category[];
  createdAt: string;
  status: RunStatus;
  message?: string;
  plan: Plan;
  lang?: 'fr' | 'en'; // langue des résultats (titres, résumés, récit)
  demo?: { note: string };
}

export interface RunState extends RunMeta {
  agents: AgentInfo[];
  actors: Actor[];
  sources: Source[];
  claims: Claim[];
  markets: Market[];
  usage: Usage;
  logs: { t: number; message: string; warn?: boolean }[];
}

export type RunEvent =
  | { type: 'run'; run: RunMeta }
  | { type: 'agent'; agent: AgentInfo }
  | { type: 'actor'; actor: Actor }
  | { type: 'source'; source: Source }
  | { type: 'claim'; claim: Claim }
  | { type: 'markets'; markets: Market[] }
  | { type: 'usage'; usage: Usage }
  | { type: 'log'; message: string; warn?: boolean }
  | { type: 'done'; status: RunStatus; message?: string };

export interface TimedEvent {
  t: number;
  e: RunEvent;
}

export interface RunFile {
  state: RunState;
  events: TimedEvent[];
}

export interface RunSummary {
  id: string;
  question: string;
  createdAt: string;
  status: RunStatus;
  confirmed: number;
  demo?: boolean;
}

export interface Estimate {
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  free: boolean;
  missingPrices: string[];
}
