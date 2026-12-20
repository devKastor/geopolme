// Vérifications sans modèle : l'extrait existe-t-il mot pour mot ? Les acteurs sont-ils dans la source ?
import { alnum, normForMatch } from '../../shared/text';

export { alnum, independentQuotes, normForMatch } from '../../shared/text';

export const MIN_QUOTE = 20;

// Les extraits peuvent contenir des coupures (« … ») : chaque morceau doit se trouver, dans l'ordre.
export function findQuote(docAlnum: string, quote: string): boolean {
  const q = quote.trim().replace(/^["'«“»”\s]+|["'«“»”\s]+$/g, '');
  if (alnum(q).length < MIN_QUOTE) return false;
  const fragments = q
    .split(/\s*(?:\[\s*(?:\.\.\.|…)\s*\]|\(\s*(?:\.\.\.|…)\s*\)|\.\.\.|…)\s*/)
    .map(alnum)
    .filter((f) => f.length >= 12);
  if (!fragments.length) return false;
  let pos = 0;
  for (const f of fragments) {
    const i = docAlnum.indexOf(f, pos);
    if (i === -1) return false;
    pos = i + f.length;
  }
  return true;
}

const CJK = /[぀-ヿ㐀-鿿가-힯]/;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Le nom figure-t-il dans le texte, comme mot entier (sauf écritures sans espaces) ?
export function mentions(docNorm: string, names: string[]): boolean {
  return names.some((raw) => {
    const n = normForMatch(raw);
    if (n.length < 2) return false;
    if (CJK.test(n)) return docNorm.includes(n);
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u').test(docNorm);
  });
}

// Un peu de texte autour de l'extrait, pour le vérificateur.
export function contextAround(doc: string, quote: string, span = 320): string {
  const docN = normForMatch(doc);
  const head = normForMatch(quote).replace(/^["'«“\s]+/, '').slice(0, 40);
  const i = head ? docN.indexOf(head) : -1;
  if (i === -1) return '';
  const start = Math.max(0, i - span);
  const end = Math.min(docN.length, i + quote.length + span);
  return `${start > 0 ? '…' : ''}${docN.slice(start, end)}${end < docN.length ? '…' : ''}`;
}
