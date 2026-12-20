import { wmJson } from './wikimedia';

// La langue vient d'un modèle : on la valide avant d'en faire un nom de domaine.
export function validLang(lang: string): string | null {
  const l = lang.trim().toLowerCase();
  return /^[a-z]{2,3}(-[a-z]{2,8})?$/.test(l) ? l : null;
}

async function api(lang: string, params: Record<string, string>): Promise<unknown> {
  const u = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  for (const [k, v] of Object.entries({ ...params, format: 'json', formatversion: '2' })) u.searchParams.set(k, v);
  return wmJson(u);
}

export async function wikiSearch(lang: string, q: string, limit = 1): Promise<string[]> {
  const l = validLang(lang);
  if (!l || !q.trim()) return [];
  const j = (await api(l, { action: 'query', list: 'search', srsearch: q.slice(0, 200), srlimit: String(limit) })) as {
    query?: { search?: { title: string }[] };
  };
  return (j.query?.search ?? []).map((s) => s.title);
}

export interface WikiArticle {
  title: string;
  url: string;
  text: string;
  touched: string | null;
  links: string[];
}

export async function wikiArticle(lang: string, title: string): Promise<WikiArticle | null> {
  const l = validLang(lang);
  if (!l) return null;
  const j = (await api(l, {
    action: 'query',
    prop: 'extracts|info|extlinks',
    explaintext: '1',
    inprop: 'url',
    ellimit: '500',
    redirects: '1',
    titles: title.slice(0, 250),
  })) as { query?: { pages?: { title: string; missing?: boolean; extract?: string; fullurl?: string; touched?: string; extlinks?: { url: string }[] }[] } };
  const p = j.query?.pages?.[0];
  if (!p || p.missing || !p.extract) return null;
  return {
    title: p.title,
    url: p.fullurl ?? `https://${l}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
    // On retire les sections de fin (références, liens externes) qui n'apportent pas de faits.
    text: p.extract.split(/\n==+ (References|Notes|External links|See also|Références|Notes et références|Liens externes|Voir aussi|Einzelnachweise|Weblinks|Referenties|Externe links) ==+\n/)[0],
    touched: p.touched ?? null,
    links: (p.extlinks ?? []).map((e) => e.url).filter((u) => /^https?:\/\//.test(u)),
  };
}
