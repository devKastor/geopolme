import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { PROVIDER_IDS } from '../shared/catalog';
import type { ModelRef, ProviderId } from '../shared/types';

// Les clés vivent hors du dépôt, dans un fichier lisible par l'utilisateur seul.
export const HOME = process.env.GEOPOLME_HOME ?? path.join(os.homedir(), '.config', 'geopolme');
const FILE = path.join(HOME, 'config.json');

const ModelRefSchema = z.object({ provider: z.enum(PROVIDER_IDS), model: z.string().min(1).max(200) });

export const TeamSchema = z.object({
  chef: ModelRefSchema.nullable(),
  chercheurs: z.array(ModelRefSchema).max(5),
  verificateur: ModelRefSchema.nullable(),
  contradicteur: ModelRefSchema.nullable(),
});
export type Team = z.infer<typeof TeamSchema>;

const ProviderConfigSchema = z.object({
  key: z.string().max(500).optional(),
  baseUrl: z.string().max(300).optional(),
  localAuth: z.boolean().optional(),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

const PriceSchema = z.object({ in: z.number().min(0).max(1000), out: z.number().min(0).max(1000) });

const StoredSchema = z.object({
  providers: z.record(z.string(), ProviderConfigSchema).optional(),
  team: TeamSchema.optional(),
  prices: z.record(z.string(), PriceSchema).optional(),
  budgetTokens: z.number().int().min(10_000).max(20_000_000).optional(),
  blockedDomains: z.array(z.string().max(253)).max(500).optional(),
});

export interface Config {
  providers: Partial<Record<ProviderId, ProviderConfig>>;
  team: Team;
  prices: Record<string, { in: number; out: number }>;
  budgetTokens: number;
  blockedDomains: string[];
}

const DEFAULTS: Config = {
  providers: {},
  team: { chef: null, chercheurs: [], verificateur: null, contradicteur: null },
  prices: {},
  budgetTokens: 500_000,
  blockedDomains: [],
};

let cache: Config | null = null;

export function loadConfig(): Config {
  if (cache) return cache;
  let stored: z.infer<typeof StoredSchema> = {};
  try {
    const parsed = StoredSchema.safeParse(JSON.parse(fs.readFileSync(FILE, 'utf8')));
    if (parsed.success) stored = parsed.data;
    else console.warn('config.json illisible, valeurs par défaut utilisées');
  } catch {
    // Premier lancement : pas encore de fichier.
  }
  cache = {
    providers: (stored.providers ?? {}) as Config['providers'],
    team: stored.team ?? structuredClone(DEFAULTS.team),
    prices: stored.prices ?? {},
    budgetTokens: stored.budgetTokens ?? DEFAULTS.budgetTokens,
    blockedDomains: stored.blockedDomains ?? [],
  };
  return cache;
}

export function saveConfig(next: Config): void {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  fs.chmodSync(FILE, 0o600);
  cache = next;
}

export function updateConfig(change: (c: Config) => void): Config {
  const next = structuredClone(loadConfig());
  change(next);
  saveConfig(next);
  return next;
}

export function refLabel(ref: ModelRef): string {
  return `${ref.provider}:${ref.model}`;
}

// Toutes les clés connues, pour les effacer des messages d'erreur avant de les afficher.
export function secrets(): string[] {
  return Object.values(loadConfig().providers)
    .map((p) => p?.key)
    .filter((k): k is string => !!k && k.length >= 8);
}

export function scrub(text: string): string {
  let out = text;
  for (const k of secrets()) out = out.split(k).join('••••');
  return out.replace(/(sk-|xai-|gsk_|AIza)[A-Za-z0-9_-]{8,}/g, '$1••••');
}
