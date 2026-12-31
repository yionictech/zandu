import { describe, expect, it } from 'vitest';
import { PRESCRIPTIONS, quoteStillValid, quoteTotal } from '../src/prescriptions.js';

describe('ordonnances en pharmacie', () => {
  it('calcule le total du devis et nettoie les lignes', () => {
    const q = quoteTotal([
      { name: ' Amoxicilline 500 mg ', quantity: 2, unitPrice: 2_500 },
      { name: 'Paracétamol générique', quantity: 1, unitPrice: 800, substitute: true },
    ]);
    expect(q.total).toBe(5_800);
    expect(q.lines[0]).toEqual({
      name: 'Amoxicilline 500 mg',
      quantity: 2,
      unitPrice: 2_500,
      substitute: false,
    });
  });

  it('refuse un devis vide, une quantité ou un prix invalides', () => {
    expect(() => quoteTotal([])).toThrow(/lignes/);
    expect(() => quoteTotal([{ name: 'Sirop', quantity: 0, unitPrice: 100 }])).toThrow(/Quantité/);
    expect(() =>
      quoteTotal([{ name: 'Sirop', quantity: 1, unitPrice: PRESCRIPTIONS.maxUnitPrice + 1 }]),
    ).toThrow(/Prix/);
    expect(() => quoteTotal([{ name: 'S', quantity: 1, unitPrice: 100 }])).toThrow(/Nom/);
  });

  it('le devis reste payable 24 h', () => {
    const quoted = new Date('2027-01-05T10:00:00Z');
    expect(quoteStillValid(quoted, new Date('2027-01-06T09:59:00Z'))).toBe(true);
    expect(quoteStillValid(quoted, new Date('2027-01-06T10:00:00Z'))).toBe(false);
  });
});
