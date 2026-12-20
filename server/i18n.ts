import { AsyncLocalStorage } from 'node:async_hooks';

// Langue de la requête (en-tête x-geopolme-lang), propagée à tout ce qu'elle lance, recherche comprise.
export type Lang = 'fr' | 'en';
export const langCtx = new AsyncLocalStorage<Lang>();

export function currentLang(): Lang {
  return langCtx.getStore() ?? 'fr';
}

// Un message en deux langues, écrit sur place : pas de clé à tenir à jour.
export function L(fr: string, en: string): string {
  return currentLang() === 'en' ? en : fr;
}

export function langOf(header: string | string[] | undefined): Lang {
  return String(header ?? '').toLowerCase().startsWith('en') ? 'en' : 'fr';
}
