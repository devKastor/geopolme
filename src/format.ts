const regions = new Intl.DisplayNames(['fr'], { type: 'region' });

export function countryName(code: string): string {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('fr-CA', { maximumFractionDigits: 1 })} M`;
  if (n >= 1000) return `${Math.round(n / 1000).toLocaleString('fr-CA')} k`;
  return n.toLocaleString('fr-CA');
}

export function usd(n: number): string {
  return `${n.toLocaleString('fr-CA', { minimumFractionDigits: n < 1 ? 2 : 0, maximumFractionDigits: 2 })} $ US`;
}

export function day(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.length === 4 ? `${iso}-01-01` : iso.length === 7 ? `${iso}-01` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (iso.length === 4) return iso;
  return d.toLocaleDateString('fr-CA', { year: 'numeric', month: 'long', ...(iso.length > 7 ? { day: 'numeric' } : {}) });
}

export function shortModel(label: string): string {
  const [provider, ...rest] = label.split(':');
  const model = rest.join(':');
  return `${model.replace(/-instruct.*$/, '').replace(/^models\//, '')} · ${provider}`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('fr-CA')} ${n > 1 ? many : one}`;
}
