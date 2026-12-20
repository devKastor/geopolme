import { langStore } from './host/node';

// Langue de la requête (en-tête x-geopolme-lang), propagée à tout ce qu'elle lance, recherche comprise.
export type Lang = 'fr' | 'en';

export function withLang<T>(lang: Lang, fn: () => T): T {
  return langStore.run(lang, fn);
}

export function currentLang(): Lang {
  return langStore.get() ?? 'fr';
}

// Un message en deux langues, écrit sur place : pas de clé à tenir à jour.
export function L(fr: string, en: string): string {
  return currentLang() === 'en' ? en : fr;
}

export function langOf(header: string | string[] | undefined): Lang {
  return String(header ?? '').toLowerCase().startsWith('en') ? 'en' : 'fr';
}
