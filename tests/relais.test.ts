import { afterEach, describe, expect, it, vi } from 'vitest';
import { licenceOk } from '../api/relais';

describe('relais : licence', () => {
  afterEach(() => vi.restoreAllMocks());

  it('refuse sans appeler kastor.ca une forme invalide', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect(await licenceOk('')).toBe(false);
    expect(await licenceOk('pas-un-courriel:GEO-PRO-1234ABCD')).toBe(false);
    expect(await licenceOk('a@b.ca:OTM-PRO-1234ABCD')).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('demande à kastor.ca et garde la réponse en cache', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ valid: true }), { status: 200 }));
    expect(await licenceOk('Jo@Exemple.ca:geo-pro-1234abcd')).toBe(true);
    expect(await licenceOk('jo@exemple.ca:GEO-PRO-1234ABCD')).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ appId: 'geopolme', email: 'jo@exemple.ca', licenseKey: 'GEO-PRO-1234ABCD' });
  });

  it('refuse une licence que kastor.ca déclare invalide', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ valid: false }), { status: 200 }));
    expect(await licenceOk('autre@exemple.ca:GEO-PRO-AAAAAAAA')).toBe(false);
  });
});
