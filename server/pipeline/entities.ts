import countries from 'i18n-iso-countries';
import { createRequire } from 'node:module';
import type { Actor, ActorInfo, ActorType } from '../../shared/types';
import type { RawActor } from './schemas';

const require = createRequire(import.meta.url);
countries.registerLocale(require('i18n-iso-countries/langs/en.json'));
countries.registerLocale(require('i18n-iso-countries/langs/fr.json'));

const SUFFIXES = new Set([
  'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'plc', 'llc', 'sa', 'nv', 'bv', 'ag',
  'se', 'gmbh', 'spa', 'sas', 'holding', 'holdings', 'group', 'groupe', 'the', 'kk', 'oy', 'ab', 'asa', 'lp',
]);

// Clé de rapprochement : « ASML Holding N.V. » et « ASML » donnent « asml ».
export function normName(s: string): string {
  const words = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b([a-z])\.(?=[a-z]\.)/g, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const kept = words.filter((w) => !SUFFIXES.has(w));
  return (kept.length ? kept : words).join(' ');
}

const frNames = new Intl.DisplayNames(['fr'], { type: 'region' });

export function countryName(code: string): string {
  try {
    return frNames.of(code) ?? code;
  } catch {
    return code;
  }
}

// Code pays tolérant : « nl », « NLD », « Netherlands », « Pays-Bas », « EU ».
export function toCountryCode(raw: string, fallbackName?: string): string | null {
  const t = raw.trim();
  const up = t.toUpperCase();
  if (up === 'EU' || up === 'UE') return 'BE';
  if (up === 'UK') return 'GB';
  if (/^[A-Z]{2}$/.test(up) && countries.isValid(up)) return up;
  if (/^[A-Z]{3}$/.test(up)) {
    const a2 = countries.alpha3ToAlpha2(up);
    if (a2) return a2;
  }
  for (const name of [t, fallbackName ?? '']) {
    if (!name) continue;
    const code = countries.getAlpha2Code(name, 'en') ?? countries.getAlpha2Code(name, 'fr');
    if (code) return code;
  }
  return null;
}

export class ActorRegistry {
  private byId = new Map<string, Actor>();
  private alias = new Map<string, string>();
  private byQid = new Map<string, string>();

  get(id: string): Actor | undefined {
    return this.byId.get(id);
  }

  all(): Actor[] {
    return [...this.byId.values()];
  }

  // L'acteur déjà connu sous ce nom, sans rien créer.
  find(raw: RawActor): Actor | undefined {
    if (raw.type === 'etat') {
      const code = toCountryCode(raw.country, raw.name);
      return code ? this.byId.get(`etat:${code}`) : undefined;
    }
    for (const k of [normName(raw.name), normName(raw.mention)]) {
      const id = this.alias.get(k);
      if (id) return this.byId.get(id);
    }
    return undefined;
  }

  // Rend l'acteur (existant ou nouveau) et s'il vient d'être créé ou complété.
  // Avec une fiche Wikidata : même entité, même acteur (« TSMC » et son nom complet), et pays du siège.
  resolve(raw: RawActor, info?: ActorInfo | null): { actor: Actor; changed: boolean } | { error: string } {
    const type: ActorType = raw.type;
    const code = toCountryCode(raw.country, type === 'etat' ? raw.name : undefined);
    if (!code) return { error: `pays inconnu pour « ${raw.name} »` };

    if (type === 'etat') {
      const id = `etat:${code}`;
      const existing = this.byId.get(id);
      if (existing) return { actor: existing, changed: this.addAlias(existing, raw.mention) };
      const actor: Actor = { id, name: countryName(code), type, country: code, aliases: [] };
      this.byId.set(id, actor);
      this.addAlias(actor, raw.mention);
      return { actor, changed: true };
    }

    const keys = [normName(raw.name), normName(raw.mention)].filter((k) => k.length >= 2);
    if (!keys.length) return { error: 'nom vide' };
    const byQid = info ? this.byQid.get(info.qid) : undefined;
    for (const k of byQid ? [keys[0]] : keys) {
      const id = byQid ?? this.alias.get(k);
      const existing = id ? this.byId.get(id) : undefined;
      if (existing) {
        const named = byQid ? this.addAlias(existing, raw.name) : false;
        const added = keys.map((x) => this.registerKey(x, existing.id)).some(Boolean);
        const mentioned = this.addAlias(existing, raw.mention);
        return { actor: existing, changed: named || added || mentioned };
      }
    }
    const id = `a:${keys[0]}`;
    const actor: Actor = { id, name: raw.name, type, country: code, aliases: [] };
    if (info !== undefined) actor.info = info;
    if (info?.country && info.country !== code) {
      actor.country = info.country;
      actor.modelCountry = code;
    }
    if (info && info.kind !== type && type !== 'personne') {
      actor.type = info.kind;
      actor.modelType = type;
    }
    if (info) this.byQid.set(info.qid, id);
    this.byId.set(id, actor);
    for (const k of keys) this.registerKey(k, id);
    this.addAlias(actor, raw.mention);
    return { actor, changed: true };
  }

  markFocus(id: string): void {
    const a = this.byId.get(id);
    if (a) a.focus = true;
  }

  private registerKey(key: string, id: string): boolean {
    if (this.alias.has(key)) return false;
    this.alias.set(key, id);
    return true;
  }

  private addAlias(actor: Actor, mention: string): boolean {
    const m = mention.trim();
    if (!m || m === actor.name || actor.aliases.includes(m) || actor.aliases.length >= 8) return false;
    actor.aliases.push(m);
    return true;
  }
}
