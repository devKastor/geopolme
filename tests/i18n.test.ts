import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { fr } from '../src/i18n/fr';
import { localize } from '../server/llm';
import { langOf } from '../server/i18n';

describe('langues', () => {
  it('les deux dictionnaires ont les mêmes clés, sans texte vide', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
    for (const v of [...Object.values(fr), ...Object.values(en)]) expect(v.trim()).not.toBe('');
  });
  it('les formes plurielles et les variables existent dans les deux langues', () => {
    for (const k of Object.keys(fr) as (keyof typeof fr)[]) {
      expect(fr[k].includes('|')).toBe(en[k].includes('|'));
      expect((fr[k].match(/\{\w+\}/g) ?? []).sort()).toEqual((en[k].match(/\{\w+\}/g) ?? []).sort());
    }
  });
  it('les consignes demandent l’anglais quand l’interface est en anglais', () => {
    expect(localize('Réponds en français.', 'en')).toContain('English');
    expect(localize('Réponds en français.', 'fr')).toBe('Réponds en français.');
    expect(langOf('en')).toBe('en');
    expect(langOf(undefined)).toBe('fr');
  });
});
