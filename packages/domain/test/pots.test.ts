import { describe, expect, it } from 'vitest';
import { currentRound, drawOrder, potSettlement, roundDueDate, shareCode } from '../src/pots.js';

describe('cagnottes et tontines', () => {
  it('frais de la cagnotte', () => {
    expect(potSettlement(100_000)).toEqual({ fee: 3000, net: 97_000 });
    expect(potSettlement(999)).toEqual({ fee: 29, net: 970 });
    expect(() => potSettlement(0)).toThrow();
  });

  it('code de partage', () => {
    const code = shareCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('échéances hebdomadaires et mensuelles (fin de mois)', () => {
    expect(roundDueDate('2027-01-10', 'weekly', 2)).toBe('2027-01-24');
    expect(roundDueDate('2027-01-31', 'monthly', 1)).toBe('2027-02-28');
    expect(roundDueDate('2027-11-15', 'monthly', 3)).toBe('2028-02-15');
    expect(currentRound('2027-01-10', 'weekly', 4, '2027-01-11')).toBe(1);
    expect(currentRound('2027-01-10', 'weekly', 4, '2027-01-10')).toBe(0);
    expect(currentRound('2027-01-10', 'weekly', 4, '2027-03-01')).toBe(4);
  });

  it('tirage de l’ordre : une permutation', () => {
    const order = drawOrder([1, 2, 3, 4, 5]);
    expect([...order].sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
