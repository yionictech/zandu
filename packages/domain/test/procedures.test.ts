import { describe, expect, it } from 'vitest';
import {
  normalizePieces,
  procedureGuide,
  procedureReminderDue,
  PROCEDURES,
} from '../src/procedures.js';

describe('démarches administratives', () => {
  it('chaque démarche a ses pièces et un identifiant unique', () => {
    expect(new Set(PROCEDURES.map((p) => p.id)).size).toBe(PROCEDURES.length);
    for (const p of PROCEDURES) expect(p.pieces.length).toBeGreaterThan(0);
    expect(() => procedureGuide('inconnue')).toThrow('Démarche inconnue');
  });

  it('pièces cochées dans l’ordre du guide, pièce inconnue refusée', () => {
    const g = procedureGuide('casier-judiciaire');
    expect(normalizePieces(g, ['Pièce d’identité', 'Pièce d’identité'])).toEqual([
      'Pièce d’identité',
    ]);
    expect(() => normalizePieces(g, ['Photo'])).toThrow('Pièce inconnue');
  });

  it('rappel dans les 24 h avant le rendez-vous', () => {
    const now = new Date('2027-01-10T08:00:00Z');
    expect(procedureReminderDue(new Date('2027-01-11T07:00:00Z'), now)).toBe(true);
    expect(procedureReminderDue(new Date('2027-01-12T09:00:00Z'), now)).toBe(false);
    expect(procedureReminderDue(new Date('2027-01-10T07:00:00Z'), now)).toBe(false);
  });
});
