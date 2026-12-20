// Normalisation de texte commune : comparaison d'extraits et de noms.

export function normForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/­/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function alnum(s: string): string {
  return normForMatch(s).replace(/[^\p{L}\p{N}]/gu, '');
}

// Nombre de sources indépendantes : un même extrait repris par plusieurs sites ne compte qu'une fois.
export function independentQuotes(quotes: string[]): number {
  return new Set(quotes.map((q) => alnum(q).slice(0, 80))).size;
}
