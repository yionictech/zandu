import { describe, expect, it } from 'vitest';
import {
  assertBudget,
  courierPayableAccount,
  errandSettlement,
  PlatformAccounts,
  releaseEscrow,
  sellerPayableAccount,
} from '../src/index.js';

describe('Courses au marché', () => {
  it('budget borné, reste remboursé, jamais plus que le budget', () => {
    expect(() => assertBudget(500)).toThrow(/Budget/);
    expect(() => assertBudget(15_000)).not.toThrow();
    expect(errandSettlement(15_000, 12_350)).toEqual({ spent: 12_350, unused: 2_650 });
    expect(() => errandSettlement(15_000, 15_500)).toThrow(/dépasse/);
  });

  it('les achats reviennent au partenaire de livraison, pas à un vendeur', () => {
    // Budget 15 000, dépensé 12 350 (2 650 remboursés), course 2 000 dont 1 400 au livreur.
    const r = releaseEscrow({
      orderId: 'e',
      sellerId: 'zandu',
      courierPartnerId: 'c',
      itemsSubtotal: 15_000,
      deliveryFee: 2_000,
      courierShare: 1_400,
      commissionTotal: 0,
      refundedAmount: 2_650,
      itemsPayee: 'courier',
    });
    const courier = r.journal.lines
      .filter((l) => l.account === courierPayableAccount('c'))
      .reduce((n, l) => n + l.amount, 0);
    expect(courier).toBe(-(12_350 + 1_400));
    expect(r.journal.lines.some((l) => l.account === sellerPayableAccount('zandu'))).toBe(false);
    expect(r.journal.lines).toContainEqual({
      account: PlatformAccounts.deliveryRevenue,
      amount: -600,
      orderId: 'e',
    });
  });
});
