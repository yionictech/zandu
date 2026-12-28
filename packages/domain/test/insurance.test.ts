import { describe, expect, it } from 'vitest';
import {
  certificateNumber,
  checkClaim,
  extendPaidUntil,
  insurancePlan,
  insurancePrice,
  policyState,
  premiumReminderDue,
} from '../src/insurance.js';

const now = new Date('2027-01-10T10:00:00Z');

describe('petites assurances', () => {
  it('prix et commission, durées permises', () => {
    expect(insurancePrice(insurancePlan('moto-tiers'), 3)).toEqual({
      total: 7_500,
      supplier: 6_750,
      margin: 750,
    });
    expect(() => insurancePrice(insurancePlan('moto-tiers'), 2)).toThrow('1, 3, 6 ou 12');
    expect(() => insurancePlan('vie')).toThrow('Formule inconnue');
  });

  it('échéance prolongée à partir d’aujourd’hui ou de l’échéance en cours', () => {
    expect(extendPaidUntil(null, 1, now)).toBe('2027-02-08');
    expect(extendPaidUntil('2027-01-20', 1, now)).toBe('2027-02-19');
    expect(extendPaidUntil('2026-12-01', 1, now)).toBe('2027-02-08');
  });

  it('états : en attente, actif, grâce, expiré, résilié ; rappel', () => {
    expect(policyState(null, false, now)).toBe('pending');
    expect(policyState('2027-01-10', false, now)).toBe('active');
    expect(policyState('2027-01-01', false, now)).toBe('grace');
    expect(policyState('2026-12-20', false, now)).toBe('lapsed');
    expect(policyState('2027-02-01', true, now)).toBe('cancelled');
    expect(premiumReminderDue('2027-01-12', now)).toBe(true);
    expect(premiumReminderDue('2027-01-20', now)).toBe(false);
  });

  it('sinistre : délai d’attente, contrat à jour, pas dans le futur', () => {
    const sante = insurancePlan('sante-essentiel');
    expect(() => checkClaim(sante, '2027-01-01', '2027-01-30', '2027-01-05', now)).toThrow(
      'Couvert 30 jours',
    );
    const moto = insurancePlan('moto-tiers');
    expect(() => checkClaim(moto, '2027-01-01', '2027-01-30', '2027-01-05', now)).not.toThrow();
    expect(() => checkClaim(moto, '2027-01-01', '2027-01-30', '2027-01-11', now)).toThrow('futur');
    expect(certificateNumber(() => 0)).toBe('ZA-AAAA-AAAA');
  });
});
