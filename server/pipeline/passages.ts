import { normForMatch } from './verify';

// Garde les paragraphes utiles d'un long document, dans leur ordre d'origine.
export function selectPassages(text: string, keywords: string[], maxChars: number): string {
  if (text.length <= maxChars) return text;
  const paras = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 30);
  const kws = [...new Set(keywords.map((k) => normForMatch(k)).filter((k) => k.length >= 3))];
  const scored = paras.map((p, i) => {
    const n = normForMatch(p);
    let score = 0;
    for (const k of kws) {
      let from = 0;
      let hits = 0;
      while (hits < 3) {
        const at = n.indexOf(k, from);
        if (at === -1) break;
        hits++;
        from = at + k.length;
      }
      score += hits;
    }
    if (/\b(19|20)\d{2}\b/.test(p)) score += 0.3;
    return { i, p, score: score + (i === 0 ? 0.5 : 0) };
  });
  const chosen: typeof scored = [];
  let total = 0;
  for (const s of [...scored].sort((x, y) => y.score - x.score)) {
    if (s.score <= 0.5 && chosen.length > 0) break;
    if (total + s.p.length > maxChars) continue;
    chosen.push(s);
    total += s.p.length + 2;
  }
  if (!chosen.length) return text.slice(0, maxChars);
  return chosen
    .sort((x, y) => x.i - y.i)
    .map((s) => s.p)
    .join('\n\n');
}
