import { describe, expect, it } from 'vitest';
import type { RunState } from '../shared/types';
import { coerceStory, storyClaims } from '../server/addons/recit';
import { chapterEnd } from '../src/addons/recit';

const claim = (id: string, a: string, b: string, eventDate: string | null, status = 'confirmee') =>
  ({ id, a, b, relation: 'allie', label: 'allié de', quote: 'q', summary: 's', eventDate, sourceId: 's1', agentId: 'c1', model: 'm', status, level: 'reference' }) as never;

const run = {
  id: 'r1',
  question: 'Q',
  status: 'fini',
  actors: [],
  claims: [claim('k1', 'A', 'B', '1939-09-01'), claim('k2', 'B', 'C', '1941-12-07'), claim('k3', 'A', 'C', null, 'rejetee')],
} as unknown as RunState;

describe('récit', () => {
  it('ne garde que les liens vérifiés, datés en premier', () => {
    expect(storyClaims(run).map((c) => c.id)).toEqual(['k1', 'k2']);
  });

  it('retire les liens inventés et les chapitres sans lien', () => {
    const s = coerceStory(
      {
        title: 'T',
        chapters: [
          { title: 'Début', from: 1939, to: 1939, text: 'x', claims: ['k1', 'zz'] },
          { title: 'Inventé', from: 1940, to: 1940, text: 'y', claims: ['k3', 'nope'] },
          { title: 'Suite', from: 1941, to: 99999, text: 'z', claims: ['k2'] },
        ],
      },
      run,
    );
    expect(s.chapters.map((c) => c.title)).toEqual(['Début', 'Suite']);
    expect(s.chapters[0].claims).toEqual(['k1']);
    expect(s.chapters[0].actors).toEqual(['A', 'B']);
    expect(s.chapters[1].to).toBeNull();
  });

  it('refuse un récit qui ne cite rien', () => {
    expect(() => coerceStory({ title: 'T', chapters: [{ title: 'a', from: null, to: null, text: 'b', claims: ['x'] }] }, run)).toThrow();
  });

  it('la fin d’un chapitre est sa dernière année', () => {
    const ys = new Map([['k1', 1939], ['k2', 1941]]);
    expect(chapterEnd({ title: '', from: 1939, to: 1940, text: '', claims: ['k1', 'k2'], actors: [] }, ys)).toBe(1941);
    expect(chapterEnd({ title: '', from: null, to: null, text: '', claims: ['zz'], actors: [] }, ys)).toBeNull();
  });
});
