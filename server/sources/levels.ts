import type { SourceKind } from '../../shared/types';

// Le niveau d'une source se décide par son adresse, jamais par l'avis d'un modèle.

const OFFICIAL_HOSTS = [
  'un.org', 'wto.org', 'oecd.org', 'imf.org', 'worldbank.org', 'nato.int', 'iaea.org', 'icj-cij.org', 'opec.org',
  'asean.org', 'au.int', 'whitehouse.gov', 'kremlin.ru', 'elysee.fr', 'canada.ca', 'quebec.ca', 'admin.ch',
  'bundesregierung.de', 'government.nl', 'rijksoverheid.nl', 'belgium.be', 'europarl.europa.eu', 'ecb.europa.eu',
  'bis.org', 'state.gov', 'commerce.gov', 'bis.gov', 'treasury.gov', 'sec.gov', 'justice.gov', 'mfa.gov.cn',
  'mofa.go.jp', 'president.gov.ua', 'gov.uk', 'gov.il', 'gov.sg',
];

const OFFICIAL_PATTERNS = [
  /(^|\.)gov$/, /(^|\.)mil$/, /(^|\.)int$/, /(^|\.)europa\.eu$/, /(^|\.)gc\.ca$/,
  /(^|\.)(gov|gouv|gob|go|govt|gv|gob)\.[a-z]{2}$/, /(^|\.)gov\.[a-z]{2}\.[a-z]{2}$/,
  /(^|\.)gouv\.qc\.ca$/, /(^|\.)bund\.de$/, /(^|\.)overheid\.nl$/, /(^|\.)regeringen\.(se|no|dk)$/,
  /(^|\.)valtioneuvosto\.fi$/, /(^|\.)admin\.ch$/,
];

const REFERENCE_HOSTS = ['wikipedia.org', 'wikidata.org', 'britannica.com'];

function matchesHost(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\d?\./, '');
  } catch {
    return '';
  }
}

// web.archive.org/web/<date>/<adresse d'origine> : on juge la source d'origine.
export function unwrapArchive(url: string): { original: string; archived: boolean } {
  const m = /^https?:\/\/web\.archive\.org\/web\/[^/]+\/(https?:\/\/.+)$/i.exec(url);
  return m ? { original: m[1], archived: true } : { original: url, archived: false };
}

export function sourceKind(host: string): SourceKind {
  if (REFERENCE_HOSTS.some((h) => matchesHost(host, h))) return 'reference';
  if (OFFICIAL_HOSTS.some((h) => matchesHost(host, h)) || OFFICIAL_PATTERNS.some((re) => re.test(host))) return 'officiel';
  return 'presse';
}

// Le site de l'acteur lui-même (asml.com pour ASML) : une déclaration officielle de cet acteur.
export function isOwnDomain(host: string, names: string[]): boolean {
  const labels = host.split('.').slice(0, -1);
  return names.some((n) => {
    const compact = n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
    return compact.length >= 3 && labels.includes(compact);
  });
}
