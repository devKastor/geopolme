// Vocabulaire commun au serveur et à la carte.

export const PROVIDER_IDS = ['anthropic', 'openai', 'google', 'mistral', 'openrouter', 'groq', 'ollama', 'compatible'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const ACTOR_TYPE_IDS = ['etat', 'entreprise', 'institution', 'organisation', 'personne'] as const;
export type ActorType = (typeof ACTOR_TYPE_IDS)[number];

export const ACTOR_TYPES: Record<ActorType, string> = {
  etat: 'État',
  entreprise: 'Entreprise',
  institution: 'Institution',
  organisation: 'Organisation',
  personne: 'Personne publique',
};

export const RELATION_IDS = [
  'fournit', 'investit', 'detient', 'partenariat', 'accord', 'restreint', 'soutient',
  'finance', 'poursuit', 'conflit', 'alliance', 'concurrence', 'autre',
] as const;
export type RelationId = (typeof RELATION_IDS)[number];

export const RELATIONS: Record<RelationId, { label: string; directed: boolean; hint: string }> = {
  fournit: { label: 'fournit', directed: true, hint: 'A vend ou livre des biens, des machines ou une technologie à B' },
  investit: { label: 'investit dans', directed: true, hint: 'A investit dans B (capital, usine, projet)' },
  detient: { label: 'détient', directed: true, hint: 'A possède B en tout ou en partie (filiale, actionnaire)' },
  partenariat: { label: 'partenaire de', directed: false, hint: 'coopération, coentreprise, projet commun' },
  accord: { label: 'accord avec', directed: false, hint: 'traité, accord commercial ou diplomatique' },
  restreint: { label: 'restreint', directed: true, hint: 'A impose à B des contrôles, des sanctions ou une interdiction' },
  soutient: { label: 'soutient', directed: true, hint: 'A apporte à B une aide militaire, financière ou politique' },
  finance: { label: 'finance', directed: true, hint: 'A verse à B des fonds, des subventions ou des prêts' },
  poursuit: { label: 'poursuit', directed: true, hint: 'A engage une action en justice ou une enquête contre B' },
  conflit: { label: 'en conflit avec', directed: false, hint: 'affrontement armé, guerre commerciale, différend' },
  alliance: { label: 'allié de', directed: false, hint: 'alliance militaire ou politique' },
  concurrence: { label: 'concurrent de', directed: false, hint: 'A et B se disputent le même marché' },
  autre: { label: 'lié à', directed: false, hint: 'autre lien affirmé par le document' },
};

// Une personne liée à ces relations n'apparaît qu'avec une source officielle.
export const SENSITIVE_RELATIONS: RelationId[] = ['poursuit', 'conflit', 'restreint'];

export const CATEGORY_IDS = ['commerce', 'conflits', 'alliances', 'technologies', 'energie', 'finances', 'justice'] as const;
export type Category = (typeof CATEGORY_IDS)[number];
export const CATEGORIES: Record<Category, string> = {
  commerce: 'Commerce',
  conflits: 'Conflits',
  alliances: 'Alliances',
  technologies: 'Technologies',
  energie: 'Énergie',
  finances: 'Finances',
  justice: 'Justice',
};

export const LEVEL_IDS = ['officiel', 'presse', 'reference', 'mention'] as const;
export type Level = (typeof LEVEL_IDS)[number];

// Couleurs validées (contraste, daltonisme) sur la surface #0b1220.
// Le motif du trait double la couleur : l'identité ne repose jamais sur la couleur seule.
export const LEVELS: Record<Level, { label: string; color: string; dash: string | null; width: number; help: string }> = {
  officiel: { label: 'Officiel', color: '#d28e05', dash: null, width: 2.4, help: 'Gouvernement, organisme public, tribunal, ou déclaration de l’acteur lui-même' },
  presse: { label: 'Presse', color: '#338ced', dash: null, width: 1.8, help: 'Article d’un média' },
  reference: { label: 'Référence', color: '#00a888', dash: '7 4', width: 1.8, help: 'Encyclopédie (Wikipédia)' },
  mention: { label: 'Mention commune', color: '#8391a7', dash: '1.5 5', width: 1.6, help: 'Les deux acteurs sont nommés ensemble, mais le lien n’est pas affirmé' },
};
export const LEVEL_RANK: Record<Level, number> = { officiel: 0, presse: 1, reference: 2, mention: 3 };
