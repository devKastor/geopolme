import { describe, expect, it } from 'vitest';
import { yahooSymbol } from '../server/addons/bourse';
import { bestTicker } from '../src/addons/bourse';
import { yearOf } from '../src/addons/chronologie';

describe('chronologie', () => {
  it('yearOf lit l’année, le mois et le jour', () => {
    expect(yearOf('1939')).toBe(1939);
    expect(yearOf('1939-09')).toBeCloseTo(1939 + 8 / 12);
    expect(yearOf('1944-06-06')).toBeCloseTo(1944 + 5 / 12 + 5 / 365);
    expect(yearOf(null)).toBeNull();
    expect(yearOf('vers 1940')).toBeNull();
  });
});

describe('bourse', () => {
  it('yahooSymbol suit la place boursière', () => {
    expect(yahooSymbol('Nasdaq', 'ASML')).toBe('ASML');
    expect(yahooSymbol('Amsterdam Stock Exchange', 'ASML')).toBe('ASML.AS');
    expect(yahooSymbol('Taiwan Stock Exchange', '2330')).toBe('2330.TW');
    expect(yahooSymbol('Hong Kong Stock Exchange', '700')).toBe('0700.HK');
    expect(yahooSymbol('Bourse inconnue', 'XYZ')).toBeNull();
    expect(yahooSymbol('Nasdaq', 'A B<script>')).toBeNull();
  });

  it('bestTicker préfère la cotation du pays du siège, puis celle des États-Unis', () => {
    const list = [
      { exchange: 'New York Stock Exchange', symbol: 'TSM', yahoo: 'TSM' },
      { exchange: 'Taiwan Stock Exchange', symbol: '2330', yahoo: '2330.TW' },
    ];
    expect(bestTicker(list, 'TW')?.yahoo).toBe('2330.TW');
    expect(bestTicker(list, 'FR')?.yahoo).toBe('TSM');
    expect(bestTicker([{ exchange: 'X', symbol: 'Y', yahoo: null }], 'US')).toBeNull();
  });
});
