import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { docs, sha256Hex } from '../server/host/web';

describe('hôte web', () => {
  it('SHA-256 identique à celui de Node', () => {
    for (const s of ['', 'abc', 'é'.repeat(30), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000), 'c1,c2,c3'])
      expect(sha256Hex(s)).toBe(crypto.createHash('sha256').update(s).digest('hex'));
  });

  it('documents : liste un dossier sans ses sous-dossiers, copie à la lecture', () => {
    docs.write('recherches/a.json', { n: 1 });
    docs.write('recherches/b.json', { n: 2 });
    docs.write('recherches/x/c.json', { n: 3 });
    docs.write('recits/a.json', { n: 4 });
    expect(docs.list('recherches').sort()).toEqual(['a', 'b']);
    const a = docs.read('recherches/a.json') as { n: number };
    a.n = 9;
    expect(docs.read('recherches/a.json')).toEqual({ n: 1 });
    expect(docs.remove('recherches/a.json')).toBe(true);
    expect(docs.read('recherches/a.json')).toBeNull();
    docs.append('signalements.jsonl', '{"a":1}');
    docs.append('signalements.jsonl', '{"a":2}');
    expect(docs.read('signalements.jsonl')).toBe('{"a":1}\n{"a":2}\n');
    expect(() => docs.read('../x.json')).toThrow();
  });
});
