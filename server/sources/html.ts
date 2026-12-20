// Transforme une page HTML en texte lisible (titre, langue, date, paragraphes).

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', hellip: '…', middot: '·', bull: '•', shy: '', copy: '©',
  reg: '®', trade: '™', deg: '°', euro: '€', pound: '£', yen: '¥', eacute: 'é', egrave: 'è', ecirc: 'ê',
  euml: 'ë', agrave: 'à', aacute: 'á', acirc: 'â', auml: 'ä', ccedil: 'ç', icirc: 'î', iuml: 'ï', iacute: 'í',
  ocirc: 'ô', ouml: 'ö', oacute: 'ó', ucirc: 'û', uuml: 'ü', ugrave: 'ù', uacute: 'ú', ntilde: 'ñ', szlig: 'ß',
  Eacute: 'É', Egrave: 'È', Agrave: 'À', Ccedil: 'Ç', Ouml: 'Ö', Uuml: 'Ü', Auml: 'Ä', zwnj: '', zwj: '', thinsp: ' ',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[code] ?? m;
  });
}

function textOf(fragment: string): string {
  return decodeEntities(fragment.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function meta(html: string, keys: string[]): string | null {
  for (const k of keys) {
    const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*>`, 'i');
    const tag = re.exec(html)?.[0];
    const content = tag && /content=["']([^"']+)["']/i.exec(tag)?.[1];
    if (content) return decodeEntities(content).trim();
  }
  return null;
}

export interface PageDoc {
  title: string;
  text: string;
  lang: string | null;
  date: string | null;
}

export function isoDay(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(raw) ?? /^(\d{4})(\d{2})(\d{2})/.exec(raw);
  if (!m) return null;
  const y = Number(m[1]);
  if (y < 1900 || y > 2100) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function htmlToDoc(html: string): PageDoc {
  const lang = /<html[^>]*\blang=["']?([a-z]{2,3})/i.exec(html)?.[1]?.toLowerCase() ?? null;
  const title = meta(html, ['og:title', 'twitter:title']) ?? textOf(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  const date = isoDay(
    meta(html, ['article:published_time', 'og:published_time', 'datePublished', 'date', 'pubdate', 'DC.date.issued']) ??
      /"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1] ??
      /<time[^>]+datetime=["']([^"']+)["']/i.exec(html)?.[1],
  );
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|header|aside|form|button|select|figure)\b[\s\S]*?<\/\1>/gi, ' ');
  const parts: string[] = [];
  for (const m of body.matchAll(/<(p|li|h[1-4]|blockquote|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = textOf(m[2]);
    const min = m[1].toLowerCase().startsWith('h') ? 12 : 40;
    if (t.length >= min && t !== parts[parts.length - 1]) parts.push(t);
  }
  let text = parts.join('\n');
  if (text.length < 400) {
    // Page sans paragraphes balisés : on garde le texte brut.
    text = textOf(body.replace(/<\/(div|section|article|tr)>/gi, '\n')).slice(0, 60_000);
  }
  return { title: title.slice(0, 300), text, lang, date };
}
