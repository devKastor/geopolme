import { describe, expect, it } from 'vitest';
import { ActorRegistry } from '../server/pipeline/entities';
import { kindOf, pickCandidate, type Candidate } from '../server/sources/wikidata';
import type { ActorInfo } from '../shared/types';

const c = (id: string, label: string, description: string, matchText = label): Candidate => ({ id, label, description, matchText });

describe('pickCandidate', () => {
  it('préfère la maison mère à la filiale qui porte le même sigle', () => {
    const list = [
      c('Q713418', 'TSMC', 'entreprise taïwanaise'),
      c('Q29123772', 'Taiwan Semiconductor Manufacturing Company (China)', 'Chinese subsidiary of the Taiwanese semiconductor company', 'TSMC'),
    ];
    expect(pickCandidate('entreprise', 'TSMC', list, ['semiconductor'])?.c.id).toBe('Q713418');
  });

  it('écarte une marque et garde l’entreprise', () => {
    const list = [c('Q63868416', 'Nikon', 'corporate brand of Nikon Corporation'), c('Q1218180', 'Nikon', 'fabricant d’appareils photographiques japonais')];
    expect(pickCandidate('entreprise', 'Nikon', list, [])?.c.id).toBe('Q1218180');
  });

  it('refuse un sigle ambigu hors du sujet', () => {
    const list = [c('Q4508598', 'human-machine interface', 'interface allowing operators to interact with machines', 'HMI'), c('Q108587476', 'Welsh Office. Education Department', 'organization', 'HMI')];
    expect(pickCandidate('entreprise', 'HMI', list, ['semi-conducteurs'])).toBeNull();
  });

  it('cherche entreprise, organisation et institution ensemble et dit le vrai genre', () => {
    const got = pickCandidate('organisation', 'Intel', [c('Q248', 'Intel', 'entreprise d’électronique américaine')], []);
    expect(got).toEqual({ c: expect.objectContaining({ id: 'Q248' }), kind: 'entreprise', weak: false });
  });

  it('ignore les pages d’homonymie et les noms qui ne correspondent pas', () => {
    expect(pickCandidate('entreprise', 'Canon', [c('Q1', 'Canon', 'page d’homonymie d’un projet Wikimedia')], [])).toBeNull();
    expect(pickCandidate('entreprise', 'Canon', [c('Q2', 'Nikon', 'entreprise japonaise')], [])).toBeNull();
  });

  it('kindOf ne mélange pas une personne avec une entreprise', () => {
    expect(kindOf('personne', 'entreprise américaine')).toBeNull();
    expect(kindOf('institution', 'banque centrale des États-Unis')).toBe('institution');
  });
});

describe('ActorRegistry avec Wikidata', () => {
  const info = (qid: string, country: string | null, kind: ActorInfo['kind'] = 'entreprise'): ActorInfo => ({
    qid, kind, label: qid, description: null, extract: null, url: null, lang: null, country, founded: null, website: null,
  });

  it('fond un sigle et le nom complet de la même entité', () => {
    const r = new ActorRegistry();
    const a = r.resolve({ name: 'TSMC', mention: 'TSMC', type: 'entreprise', country: 'TW' }, info('Q713418', 'TW'));
    const b = r.resolve({ name: 'Taiwan Semiconductor Manufacturing Co.', mention: 'Taiwan Semiconductor Manufacturing Co.', type: 'organisation', country: 'TW' }, info('Q713418', 'TW'));
    if ('error' in a || 'error' in b) throw new Error('acteur refusé');
    expect(b.actor.id).toBe(a.actor.id);
    expect(b.actor.aliases).toContain('Taiwan Semiconductor Manufacturing Co.');
    expect(r.find({ name: 'Taiwan Semiconductor Manufacturing', mention: '', type: 'entreprise', country: 'TW' })?.id).toBe(a.actor.id);
  });

  it('prend le pays et le genre de Wikidata et garde ceux de l’IA', () => {
    const r = new ActorRegistry();
    const got = r.resolve({ name: 'Samsung', mention: 'Samsung', type: 'organisation', country: 'US' }, info('Q20716', 'KR'));
    if ('error' in got) throw new Error('acteur refusé');
    expect(got.actor).toMatchObject({ country: 'KR', modelCountry: 'US', type: 'entreprise', modelType: 'organisation' });
  });

  it('sans fiche, garde ce que dit l’IA', () => {
    const r = new ActorRegistry();
    const got = r.resolve({ name: 'Acme', mention: 'Acme', type: 'entreprise', country: 'FR' }, null);
    if ('error' in got) throw new Error('acteur refusé');
    expect(got.actor).toMatchObject({ country: 'FR', info: null });
    expect(got.actor.modelCountry).toBeUndefined();
  });
});

describe('sigles ambigus', () => {
  it('un sigle seul, sans mot du sujet, est marqué faible (le pays devra confirmer)', () => {
    const list = [c('Q1', 'Bis', 'institution financière internationale')];
    expect(pickCandidate('institution', 'BIS', list, ['semiconductor'])).toMatchObject({ weak: true });
    expect(pickCandidate('entreprise', 'TSMC', [c('Q713418', 'TSMC', 'entreprise taïwanaise de semiconductor')], ['semiconductor'])).toMatchObject({ weak: false });
  });

  it('écarte une ville et un nom de famille', () => {
    expect(pickCandidate('organisation', 'CCS', [c('Q1533', 'Caracas', 'capitale et plus grande ville du Venezuela, située le long de la rivière', 'CCS')], [])).toBeNull();
    expect(pickCandidate('entreprise', 'Cymer', [c('Q118055714', 'Cymer', 'family name')], [])).toBeNull();
  });

  it('accepte un « producteur » sans le prendre pour un produit', () => {
    expect(pickCandidate('entreprise', 'Qualcomm', [c('Q544847', 'Qualcomm', 'producteur américain de semi-conducteurs')], [])?.c.id).toBe('Q544847');
  });
});
