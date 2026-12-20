import { describe, expect, it } from 'vitest';
import { applyEvent, emptyRun } from '../shared/reduce';
import type { Claim, RunState } from '../shared/types';
import { buildEdges, defaultFilters, pairKey } from '../src/model';
import { replayDelay } from '../src/replay';

function run(): RunState {
  const s = emptyRun({ id: 'r', question: 'q', categories: [], createdAt: '', status: 'en_cours', plan: {} as never });
  applyEvent(s, { type: 'actor', actor: { id: 'a', name: 'ASML', type: 'entreprise', country: 'NL', aliases: [] } });
  applyEvent(s, { type: 'actor', actor: { id: 'b', name: 'TSMC', type: 'entreprise', country: 'TW', aliases: [] } });
  applyEvent(s, { type: 'actor', actor: { id: 'p', name: 'X', type: 'personne', country: 'US', aliases: [] } });
  applyEvent(s, { type: 'source', source: { id: 's1', url: 'https://a.gov', domain: 'a.gov', title: '', kind: 'officiel', via: 'lien', date: '2022-05-01' } });
  applyEvent(s, { type: 'source', source: { id: 's2', url: 'https://news.com', domain: 'news.com', title: '', kind: 'presse', via: 'gdelt', date: '2019-01-01' } });
  return s;
}

function claim(id: string, over: Partial<Claim>): Claim {
  return { id, a: 'a', b: 'b', relation: 'fournit', label: '', quote: `citation ${id} assez longue pour compter`, summary: '', eventDate: null, sourceId: 's1', agentId: 'c1', model: 'm', status: 'confirmee', level: 'officiel', contradictions: [], ...over };
}

describe('liens de la carte', () => {
  it('regroupe par paire, garde le meilleur niveau et le sens', () => {
    const s = run();
    applyEvent(s, { type: 'claim', claim: claim('1', {}) });
    applyEvent(s, { type: 'claim', claim: claim('2', { sourceId: 's2', level: 'presse', quote: 'une autre phrase bien différente de la première' }) });
    const e = buildEdges(s, defaultFilters(), true).get(pairKey('a', 'b'))!;
    expect(e.level).toBe('officiel');
    expect(e.direction).toBe('ab');
    expect(e.claims).toHaveLength(2);
    expect(e.independent).toBe(2);
  });

  it('cache les rejetés, et les liens en vérification sur demande', () => {
    const s = run();
    applyEvent(s, { type: 'claim', claim: claim('1', { status: 'rejetee' }) });
    expect(buildEdges(s, defaultFilters(), true).size).toBe(0);
    applyEvent(s, { type: 'claim', claim: claim('1', { status: 'proposee' }) });
    expect(buildEdges(s, defaultFilters(), true).get(pairKey('a', 'b'))!.level).toBe('pending');
    expect(buildEdges(s, defaultFilters(), false).size).toBe(0);
  });

  it('applique les filtres de niveau, de type, de période et de site', () => {
    const s = run();
    applyEvent(s, { type: 'claim', claim: claim('1', {}) });
    applyEvent(s, { type: 'claim', claim: claim('2', { b: 'p', sourceId: 's2', level: 'presse' }) });
    const f = defaultFilters();
    f.levels.delete('presse');
    expect([...buildEdges(s, f, true).keys()]).toEqual([pairKey('a', 'b')]);
    const g = defaultFilters();
    g.types.delete('personne');
    expect(buildEdges(s, g, true).size).toBe(1);
    const y = defaultFilters();
    y.years = [2021, 2023];
    expect(buildEdges(s, y, true).size).toBe(1);
    expect(buildEdges(s, defaultFilters(), true, new Set(['a.gov'])).size).toBe(1);
  });

  it('marque un lien contesté', () => {
    const s = run();
    applyEvent(s, { type: 'claim', claim: claim('1', { contradictions: [{ quote: 'q', sourceId: 's2', explanation: '', model: 'm' }] }) });
    expect(buildEdges(s, defaultFilters(), true).get(pairKey('a', 'b'))!.contested).toBe(true);
  });
});

describe('relecture', () => {
  it('raccourcit les longues attentes sans changer l’ordre', () => {
    const a = { t: 0, e: { type: 'log' as const, message: '' } };
    const b = { t: 60_000, e: { type: 'claim' as const, claim: claim('1', {}) } };
    expect(replayDelay(null, a, 1)).toBe(0);
    expect(replayDelay(a, b, 1)).toBe(1300);
    expect(replayDelay(a, b, 2)).toBe(650);
    expect(replayDelay(a, { t: 10, e: { type: 'claim', claim: claim('1', {}) } }, 1)).toBe(350);
    expect(replayDelay(a, { t: 60_000, e: { type: 'log', message: '' } }, 1)).toBe(60);
  });
});
