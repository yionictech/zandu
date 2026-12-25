import { describe, expect, it } from 'vitest';
import {
  airtimeAmount,
  billerById,
  billPrice,
  billReference,
  bundleById,
  supplierPayableAccount,
  releaseEscrow,
  topupPrice,
} from '../src/index.js';

describe('Recharges et factures', () => {
  it('crédit au prix affiché, remise de 3 % pour Zandu', () => {
    expect(topupPrice(5_000)).toEqual({ total: 5_000, supplier: 4_850, margin: 150 });
    expect(() => airtimeAmount(50)).toThrow(/Crédit/);
    expect(bundleById('airtel-4go-30j').price).toBe(3_000);
    expect(() => bundleById('inconnu')).toThrow();
  });

  it('facture : montant au facturier, 150 FCFA de frais ; référence vérifiée', () => {
    expect(billPrice(12_500)).toEqual({ total: 12_650, supplier: 12_500, margin: 150 });
    const e2c = billerById('e2c-prepaid');
    expect(billReference(e2c, '123 4567 8901')).toBe('12345678901');
    expect(() => billReference(e2c, '1234')).toThrow(/compteur/);
  });

  it('le séquestre va au fournisseur et à Zandu, pas à un vendeur', () => {
    const r = releaseEscrow({
      orderId: 's',
      sellerId: 'zandu',
      courierPartnerId: null,
      itemsSubtotal: 5_000,
      deliveryFee: 0,
      courierShare: 0,
      commissionTotal: 150,
      refundedAmount: 0,
      itemsPayee: 'supplier',
    });
    expect(r.journal.lines).toContainEqual({
      account: supplierPayableAccount('digital'),
      amount: -4_850,
      orderId: 's',
    });
  });
});
