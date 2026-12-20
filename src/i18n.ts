import { en } from './i18n/en';
import { fr } from './i18n/fr';

// Deux langues. Automatique d'après le navigateur ; le choix en haut de la page est gardé.
// Une clé absente de l'anglais est une erreur de compilation (voir i18n/en.ts).

export type Lang = 'fr' | 'en';
export type Key = keyof typeof fr;

const KEY = 'geopolme.lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'fr' || saved === 'en') return saved;
  } catch {
    /* stockage refusé */
  }
  return (navigator.languages ?? [navigator.language]).some((l) => l?.toLowerCase().startsWith('fr')) ? 'fr' : 'en';
}

export const lang: Lang = typeof navigator === 'undefined' ? 'fr' : detect();
export const locale = lang === 'fr' ? 'fr-CA' : 'en-CA';
const dict: Record<Key, string> = lang === 'fr' ? fr : en;

export function setLang(l: Lang): void {
  localStorage.setItem(KEY, l);
  location.reload();
}

// t('n.link', { n: 3 }) : « a|b » choisit la forme selon n (français : 0 et 1 au singulier).
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  let s = dict[key] ?? key;
  if (s.includes('|') && typeof vars.n === 'number') {
    const [one, many] = s.split('|');
    s = (lang === 'fr' ? vars.n < 2 : vars.n === 1) ? one : many;
  }
  return s.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    return v === undefined ? `{${k}}` : typeof v === 'number' ? v.toLocaleString(locale) : v;
  });
}

// Textes fixes de index.html : data-i18n (texte), data-i18n-aria (aria-label), data-i18n-title (title).
export function translateDom(root: ParentNode = document): void {
  document.documentElement.lang = lang;
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n as Key)));
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria as Key)));
}

// Vocabulaire partagé (types d'acteurs, relations, niveaux, catégories).
export const typeName = (x: string) => t(`type.${x}` as Key);
export const relName = (x: string) => t(`rel.${x}` as Key);
export const lvlName = (x: string) => t(`lvl.${x}` as Key);
export const catName = (x: string) => t(`cat.${x}` as Key);
