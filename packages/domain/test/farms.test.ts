import { describe, expect, it } from 'vitest';
import { checkHarvestDate, isFresh, normalizeCrops, normalizeMarketDays } from '../src/farms.js';

const now = new Date('2026-12-27T10:00:00Z');

describe('vente directe agricole', () => {
  it('accepte une récolte récente et refuse le futur ou trop ancien', () => {
    expect(checkHarvestDate('2026-12-26', now)).toBe('2026-12-26');
    expect(() => checkHarvestDate('2026-12-30', now)).toThrow('Récolte à venir');
    expect(() => checkHarvestDate('2026-09-01', now)).toThrow('trop ancienne');
    expect(() => checkHarvestDate('26/12/2026', now)).toThrow('invalide');
  });

  it('annonce fraîche une récolte de moins de 3 jours', () => {
    expect(isFresh('2026-12-26', now)).toBe(true);
    expect(isFresh('2026-12-23', now)).toBe(false);
    expect(isFresh(null, now)).toBe(false);
  });

  it('valide les productions et les jours de marché', () => {
    expect(normalizeCrops(['manioc', 'banane', 'manioc'])).toEqual(['manioc', 'banane']);
    expect(() => normalizeCrops([])).toThrow();
    expect(() => normalizeCrops(['cacao'])).toThrow();
    expect(normalizeMarketDays([6, 3, 6])).toEqual([3, 6]);
    expect(() => normalizeMarketDays([0])).toThrow();
  });
});
