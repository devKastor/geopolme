import { describe, expect, it } from 'vitest';
import { parseLooseJson } from '../server/llm/json';
import { ActorRegistry, normName, toCountryCode } from '../server/pipeline/entities';
import { coercePlan } from '../server/pipeline/plan';
import { alnum, findQuote, mentions, normForMatch } from '../server/pipeline/verify';
import { checkUrl, isPrivateAddress } from '../server/sources/fetcher';
import { isOwnDomain, sourceKind, unwrapArchive } from '../server/sources/levels';

describe('citations', () => {
  const doc = 'In 2023, ASML announced that it supplies EUV lithography systems to TSMC and Samsung. The Dutch government restricted exports.';
  const A = alnum(doc);

  it('retrouve une citation exacte, même avec une ponctuation ou une casse différente', () => {
    expect(findQuote(A, '« ASML announced that it supplies EUV lithography systems to TSMC »')).toBe(true);
    expect(findQuote(A, 'asml ANNOUNCED that it supplies euv lithography systems')).toBe(true);
  });

  it('accepte des fragments coupés par des points de suspension, dans l’ordre', () => {
    expect(findQuote(A, 'ASML announced that it supplies […] to TSMC and Samsung')).toBe(true);
    expect(findQuote(A, 'to TSMC and Samsung … ASML announced that it supplies')).toBe(false);
  });

  it('refuse une citation inventée ou trop courte', () => {
    expect(findQuote(A, 'ASML supplies EUV lithography systems to Intel and SMIC')).toBe(false);
    expect(findQuote(A, 'ASML')).toBe(false);
  });

  it('trouve un nom entier, pas un morceau de mot', () => {
    const n = normForMatch(doc);
    expect(mentions(n, ['TSMC'])).toBe(true);
    expect(mentions(n, ['SML'])).toBe(false);
    expect(mentions(normForMatch('台积电与ASML合作'), ['台积电'])).toBe(true);
  });
});

describe('adresses privées et URL', () => {
  it('bloque les adresses internes', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.10', '172.16.5.4', '169.254.169.254', '::1', 'fd00::1', '0.0.0.0', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('refuse les schémas et les ports inhabituels', () => {
    expect(() => checkUrl('file:///etc/passwd')).toThrow();
    expect(() => checkUrl('http://example.com:8080/')).toThrow();
    expect(() => checkUrl('http://127.0.0.1/')).toThrow();
    expect(checkUrl('https://www.asml.com/en/news').hostname).toBe('www.asml.com');
  });
});

describe('niveau des sources', () => {
  it('classe selon le site, jamais selon le modèle', () => {
    expect(sourceKind('www.rijksoverheid.nl')).toBe('officiel');
    expect(sourceKind('www.bis.doc.gov')).toBe('officiel');
    expect(sourceKind('en.wikipedia.org')).toBe('reference');
    expect(sourceKind('www.reuters.com')).toBe('presse');
  });

  it('reconnaît le site de l’acteur lui-même', () => {
    expect(isOwnDomain('www.asml.com', ['ASML Holding', 'ASML'])).toBe(true);
    expect(isOwnDomain('www.general.com', ['General Motors'])).toBe(false);
    expect(isOwnDomain('www.reuters.com', ['ASML'])).toBe(false);
  });

  it('déballe une copie archivée', () => {
    expect(unwrapArchive('https://web.archive.org/web/2020/https://www.ccs.gov.sg/x')).toEqual({ original: 'https://www.ccs.gov.sg/x', archived: true });
    expect(unwrapArchive('https://www.ccs.gov.sg/x').archived).toBe(false);
  });
});

describe('acteurs', () => {
  it('normalise les noms d’entreprises', () => {
    expect(normName('ASML Holding N.V.')).toBe(normName('ASML'));
  });

  it('convertit les pays', () => {
    expect(toCountryCode('NL')).toBe('NL');
    expect(toCountryCode('NLD')).toBe('NL');
    expect(toCountryCode('UK')).toBe('GB');
    expect(toCountryCode('Pays-Bas')).toBe('NL');
    expect(toCountryCode('nowhere')).toBeNull();
  });

  it('fusionne deux mentions du même acteur', () => {
    const reg = new ActorRegistry();
    const a = reg.resolve({ name: 'ASML Holding', mention: 'ASML', type: 'entreprise', country: 'NL' });
    const b = reg.resolve({ name: 'ASML', mention: 'ASML Holding N.V.', type: 'entreprise', country: 'NL' });
    expect('actor' in a && 'actor' in b && a.actor.id === b.actor.id).toBe(true);
    const e = reg.resolve({ name: 'Netherlands', mention: 'the Netherlands', type: 'etat', country: 'NL' });
    expect('actor' in e && e.actor.id).toBe('etat:NL');
  });
});

describe('réponses des modèles', () => {
  it('lit un JSON entouré de texte ou avec une virgule de trop', () => {
    expect(parseLooseJson('Voici :\n```json\n{"a": [1, 2,],}\n```')).toEqual({ a: [1, 2] });
  });

  it('borne le plan du chef', () => {
    const plan = coercePlan(
      {
        focus: { name: 'ASML', type: 'company', country: 'Netherlands' },
        suggestedAgents: 9,
        angles: [
          { title: 'Clients', queries: ['ASML customers'], wikipedia: [{ lang: 'en', title: 'ASML Holding' }] },
          { title: 'Export', queries: ['ASML export controls'], wikipedia: [{ lang: 'bad lang!', title: 'X' }] },
        ],
      },
      'ASML',
      'ollama:test',
    );
    expect(plan.focus).toEqual({ name: 'ASML', type: 'entreprise', country: 'NL' });
    expect(plan.suggestedAgents).toBe(2);
    expect(plan.angles[1].wikipedia).toEqual([]);
    expect(plan.keywords).toContain('ASML');
  });

  it('ajoute un angle de secours quand le plan est vide', () => {
    const plan = coercePlan({}, 'Le lithium en Amérique du Sud', 'm');
    expect(plan.angles).toHaveLength(1);
    expect(plan.suggestedAgents).toBe(1);
  });
});
