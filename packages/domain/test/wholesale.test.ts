import { describe, expect, it } from 'vitest';
import { checkMinQuantity, unitPriceInPack } from '../src/wholesale.js';

describe('réassort grossistes', () => {
  it("prix à l'unité d'un carton", () => {
    expect(unitPriceInPack(12_500, 24)).toBe(521);
    expect(unitPriceInPack(12_500, null)).toBeNull();
    expect(unitPriceInPack(12_500, 1)).toBeNull();
  });

  it('minimum de cartons', () => {
    expect(() => checkMinQuantity(2, 2)).not.toThrow();
    expect(() => checkMinQuantity(1, 3)).toThrow(/Minimum 3 cartons/);
    expect(() => checkMinQuantity(0, 1)).toThrow(/Minimum 1 carton pour/);
  });
});
