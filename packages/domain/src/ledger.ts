import { DomainError } from './errors.js';
import { assertAmount, assertPositiveAmount, prorate, sum } from './money.js';

/**
 * Grand livre en partie double. Chaque mouvement d'argent est une « transaction » dont les
 * lignes somment à zéro (débit > 0, crédit < 0). Les fonctions ci-dessous sont les SEULES
 * façons de produire une écriture : la plateforme ne peut pas « inventer » de l'argent.
 *
 * Plan de comptes :
 *   asset:provider_cash:<agrégateur>   argent réellement détenu chez l'agrégateur agréé
 *   liability:escrow                   séquestre : argent des acheteurs, ventilé par commande
 *   liability:seller_payable:<id>      solde dû au vendeur (disponible au reversement)
 *   liability:courier_payable:<id>     dû au partenaire de livraison
 *   liability:refunds_in_transit       remboursements décidés, pas encore confirmés
 *   liability:payouts_in_transit       reversements envoyés, pas encore confirmés
 *   liability:pot:<id>                 cagnotte : dons reçus, pas encore versés
 *   liability:suspense                 paiements tardifs à rembourser, écarts à expliquer
 *   liability:platform_funding         apports de Zandu sur son compte agrégateur
 *   revenue:commission                 commissions de la plateforme
 *   revenue:delivery_margin            marge sur la livraison
 *   expense:payment_fees               frais Mobile Money / agrégateur
 *   expense:loyalty_rewards            points fidélité utilisés (réduction payée par Zandu)
 */
export const PlatformAccounts = {
  escrow: 'liability:escrow',
  refundsInTransit: 'liability:refunds_in_transit',
  payoutsInTransit: 'liability:payouts_in_transit',
  suspense: 'liability:suspense',
  platformFunding: 'liability:platform_funding',
  commissionRevenue: 'revenue:commission',
  deliveryRevenue: 'revenue:delivery_margin',
  paymentFees: 'expense:payment_fees',
  loyaltyRewards: 'expense:loyalty_rewards',
} as const;

export const providerCashAccount = (provider: string): string => `asset:provider_cash:${provider}`;
export const sellerPayableAccount = (sellerId: string): string =>
  `liability:seller_payable:${sellerId}`;
export const courierPayableAccount = (partnerId: string): string =>
  `liability:courier_payable:${partnerId}`;
/** Dû au fournisseur de recharges et de factures (agrégateur de services). */
export const supplierPayableAccount = (supplier: string): string =>
  `liability:supplier_payable:${supplier}`;

/** Dons d'une cagnotte, en attente de versement à l'organisateur. */
export const potAccount = (potId: string): string => `liability:pot:${potId}`;

export type AccountType = 'asset' | 'liability' | 'revenue' | 'expense';

export function accountType(code: string): AccountType {
  const prefix = code.split(':', 1)[0];
  if (
    prefix === 'asset' ||
    prefix === 'liability' ||
    prefix === 'revenue' ||
    prefix === 'expense'
  ) {
    return prefix;
  }
  throw new DomainError('invalid_account', `Compte inconnu : ${code}`);
}

/** Solde « naturel » : positif pour un actif/une charge débiteurs, un passif/un produit créditeurs. */
export function naturalBalance(code: string, rawSum: number): number {
  const type = accountType(code);
  return type === 'asset' || type === 'expense' ? rawSum : 0 - rawSum; // 0 - x évite -0
}

export type JournalKind =
  | 'payment_captured'
  | 'late_payment_captured'
  | 'escrow_released'
  | 'refund_reserved'
  | 'refund_settled'
  | 'payout_reserved'
  | 'payout_settled'
  | 'payout_reversed'
  | 'provider_fee'
  | 'reconciliation_adjustment'
  | 'loyalty_restored'
  | 'pot_donation_captured'
  | 'pot_payout_reserved'
  | 'pot_payout_reversed';

export interface JournalLine {
  account: string;
  amount: number;
  orderId?: string;
}

export interface Journal {
  kind: JournalKind;
  /** Clé métier unique en base : rejouer la même opération ne crée jamais une 2e écriture. */
  idempotencyKey: string;
  refs: { paymentId?: string; orderId?: string; payoutId?: string; refundId?: string };
  lines: JournalLine[];
}

export function assertBalanced(journal: Journal): void {
  if (journal.lines.length < 2) {
    throw new DomainError('unbalanced_journal', 'Une écriture compte au moins deux lignes', {
      kind: journal.kind,
    });
  }
  for (const line of journal.lines) {
    accountType(line.account);
    if (!Number.isSafeInteger(line.amount) || line.amount === 0) {
      throw new DomainError('unbalanced_journal', 'Ligne comptable invalide', { line });
    }
  }
  const total = sum(journal.lines.map((l) => l.amount));
  if (total !== 0) {
    throw new DomainError('unbalanced_journal', `Écriture déséquilibrée (somme ${total})`, {
      kind: journal.kind,
    });
  }
}

function journal(
  kind: JournalKind,
  idempotencyKey: string,
  refs: Journal['refs'],
  lines: JournalLine[],
): Journal {
  const j: Journal = { kind, idempotencyKey, refs, lines: lines.filter((l) => l.amount !== 0) };
  assertBalanced(j);
  return j;
}

/**
 * Paiement confirmé : l'argent entre chez l'agrégateur et est bloqué en séquestre, commande par
 * commande. Points fidélité utilisés : Zandu paie cette part (charge), le séquestre reçoit le
 * montant entier des commandes.
 */
export function capturePayment(input: {
  paymentId: string;
  provider: string;
  orders: ReadonlyArray<{ orderId: string; total: number }>;
  loyaltyPoints?: number;
}): Journal {
  input.orders.forEach((o) => assertPositiveAmount(o.total, 'total commande'));
  const loyalty = input.loyaltyPoints ?? 0;
  assertAmount(loyalty, 'points fidélité');
  const amount = sum(input.orders.map((o) => o.total)) - loyalty;
  assertPositiveAmount(amount, 'montant payé');
  return journal('payment_captured', `capture:${input.paymentId}`, { paymentId: input.paymentId }, [
    { account: providerCashAccount(input.provider), amount },
    { account: PlatformAccounts.loyaltyRewards, amount: loyalty },
    ...input.orders.map((o) => ({
      account: PlatformAccounts.escrow,
      amount: -o.total,
      orderId: o.orderId,
    })),
  ]);
}

/**
 * Paiement confirmé après expiration : la commande est déjà annulée. L'argent va en compte
 * d'attente avant remboursement. Même clé que capturePayment : un paiement n'est capturé qu'une fois.
 */
export function captureLatePayment(input: {
  paymentId: string;
  provider: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'late_payment_captured',
    `capture:${input.paymentId}`,
    { paymentId: input.paymentId },
    [
      { account: providerCashAccount(input.provider), amount: input.amount },
      { account: PlatformAccounts.suspense, amount: -input.amount },
    ],
  );
}

export interface EscrowReleaseInput {
  orderId: string;
  sellerId: string;
  courierPartnerId: string | null;
  itemsSubtotal: number;
  deliveryFee: number;
  courierShare: number;
  commissionTotal: number;
  /** Montant déjà remboursé (remboursement partiel décidé par le support). */
  refundedAmount: number;
  /**
   * À qui reviennent les articles : le vendeur (achat), ou le partenaire de livraison dont le
   * livreur a avancé l'argent (courses au marché).
   */
  itemsPayee?: 'seller' | 'courier' | 'supplier';
}

export interface EscrowRelease {
  journal: Journal;
  sellerNet: number;
  commission: number;
}

/**
 * Libération du séquestre à la fin de la commande : le vendeur est crédité du montant des
 * articles moins la commission ; le livreur de sa part ; la plateforme de sa commission et de
 * sa marge livraison. Après un remboursement partiel, la commission est réduite au prorata.
 */
export function releaseEscrow(input: EscrowReleaseInput): EscrowRelease {
  const { itemsSubtotal, deliveryFee, courierShare, commissionTotal, refundedAmount } = input;
  // Un envoi de colis n'a pas d'articles : seulement des frais de livraison.
  assertAmount(itemsSubtotal, 'sous-total articles');
  assertAmount(deliveryFee, 'frais de livraison');
  assertPositiveAmount(itemsSubtotal + deliveryFee, 'total commande');
  assertAmount(courierShare, 'part livreur');
  assertAmount(commissionTotal, 'commission');
  assertAmount(refundedAmount, 'montant remboursé');
  if (
    courierShare > deliveryFee ||
    commissionTotal > itemsSubtotal ||
    refundedAmount > itemsSubtotal
  ) {
    throw new DomainError('invalid_release', 'Montants de commande incohérents', { ...input });
  }
  if (courierShare > 0 && input.courierPartnerId === null) {
    throw new DomainError('invalid_release', 'Aucun partenaire de livraison à rémunérer', {
      orderId: input.orderId,
    });
  }

  const keptItems = itemsSubtotal - refundedAmount;
  const commission =
    refundedAmount === 0 ? commissionTotal : prorate(commissionTotal, keptItems, itemsSubtotal);
  const sellerNet = keptItems - commission;
  const escrowed = keptItems + deliveryFee;

  const toCourier = input.itemsPayee === 'courier';
  if (toCourier && keptItems > 0 && input.courierPartnerId === null)
    throw new DomainError('invalid_release', 'Aucun partenaire de livraison à rembourser', {
      orderId: input.orderId,
    });
  const lines: JournalLine[] = [
    { account: PlatformAccounts.escrow, amount: escrowed, orderId: input.orderId },
    {
      account: toCourier
        ? courierPayableAccount(input.courierPartnerId!)
        : input.itemsPayee === 'supplier'
          ? supplierPayableAccount('digital')
          : sellerPayableAccount(input.sellerId),
      amount: -sellerNet,
      orderId: input.orderId,
    },
    { account: PlatformAccounts.commissionRevenue, amount: -commission, orderId: input.orderId },
    {
      account: PlatformAccounts.deliveryRevenue,
      amount: -(deliveryFee - courierShare),
      orderId: input.orderId,
    },
  ];
  if (courierShare > 0) {
    lines.push({
      account: courierPayableAccount(input.courierPartnerId!),
      amount: -courierShare,
      orderId: input.orderId,
    });
  }

  return {
    journal: journal(
      'escrow_released',
      `release:${input.orderId}`,
      { orderId: input.orderId },
      lines,
    ),
    sellerNet,
    commission,
  };
}

/**
 * Commande annulée ou remboursée après un paiement en points : la part payée en points sort du
 * séquestre et revient à Zandu (la charge est annulée) ; les points sont recrédités au client.
 */
export function restoreLoyalty(input: { key: string; orderId: string; points: number }): Journal {
  assertPositiveAmount(input.points, 'points');
  return journal('loyalty_restored', `loyalty:${input.key}`, { orderId: input.orderId }, [
    { account: PlatformAccounts.escrow, amount: input.points, orderId: input.orderId },
    { account: PlatformAccounts.loyaltyRewards, amount: -input.points },
  ]);
}

/** Remboursement décidé : l'argent quitte le séquestre (ou le compte d'attente) vers « en cours ». */
export function reserveRefund(input: {
  refundId: string;
  amount: number;
  source: { kind: 'escrow'; orderId: string } | { kind: 'suspense'; paymentId: string };
}): Journal {
  assertPositiveAmount(input.amount);
  const { source } = input;
  const debit: JournalLine =
    source.kind === 'escrow'
      ? { account: PlatformAccounts.escrow, amount: input.amount, orderId: source.orderId }
      : { account: PlatformAccounts.suspense, amount: input.amount };
  const refs =
    source.kind === 'escrow'
      ? { refundId: input.refundId, orderId: source.orderId }
      : { refundId: input.refundId, paymentId: source.paymentId };
  return journal('refund_reserved', `refund_reserve:${input.refundId}`, refs, [
    debit,
    { account: PlatformAccounts.refundsInTransit, amount: -input.amount },
  ]);
}

/** L'agrégateur confirme le remboursement : l'argent quitte réellement la plateforme. */
export function settleRefund(input: {
  refundId: string;
  provider: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'refund_settled',
    `refund_settle:${input.refundId}`,
    { refundId: input.refundId },
    [
      { account: PlatformAccounts.refundsInTransit, amount: input.amount },
      { account: providerCashAccount(input.provider), amount: -input.amount },
    ],
  );
}

/** Don confirmé : l'argent entre chez l'agrégateur, au compte de la cagnotte. */
export function capturePotDonation(input: {
  paymentId: string;
  provider: string;
  potId: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'pot_donation_captured',
    `capture:${input.paymentId}`,
    { paymentId: input.paymentId },
    [
      { account: providerCashAccount(input.provider), amount: input.amount },
      { account: potAccount(input.potId), amount: -input.amount },
    ],
  );
}

/**
 * Clôture de la cagnotte : tout le solde quitte son compte ; les frais de service vont en
 * commission, le reste part en reversement vers l'organisateur.
 */
export function reservePotPayout(input: {
  payoutId: string;
  potId: string;
  collected: number;
  fee: number;
}): Journal {
  assertPositiveAmount(input.collected, 'montant collecté');
  assertAmount(input.fee, 'frais');
  const net = input.collected - input.fee;
  assertPositiveAmount(net, 'montant versé');
  return journal(
    'pot_payout_reserved',
    `payout_reserve:${input.payoutId}`,
    { payoutId: input.payoutId },
    [
      { account: potAccount(input.potId), amount: input.collected },
      { account: PlatformAccounts.commissionRevenue, amount: -input.fee },
      { account: PlatformAccounts.payoutsInTransit, amount: -net },
    ],
  );
}

/** Échec définitif du versement de la cagnotte : le montant revient sur son compte. */
export function reversePotPayout(input: {
  payoutId: string;
  potId: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'pot_payout_reversed',
    `payout_reverse:${input.payoutId}`,
    { payoutId: input.payoutId },
    [
      { account: PlatformAccounts.payoutsInTransit, amount: input.amount },
      { account: potAccount(input.potId), amount: -input.amount },
    ],
  );
}

/** Reversement demandé : le solde vendeur est réservé pour éviter de le dépenser deux fois. */
export function reservePayout(input: {
  payoutId: string;
  sellerId: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'payout_reserved',
    `payout_reserve:${input.payoutId}`,
    { payoutId: input.payoutId },
    [
      { account: sellerPayableAccount(input.sellerId), amount: input.amount },
      { account: PlatformAccounts.payoutsInTransit, amount: -input.amount },
    ],
  );
}

export function settlePayout(input: {
  payoutId: string;
  provider: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'payout_settled',
    `payout_settle:${input.payoutId}`,
    { payoutId: input.payoutId },
    [
      { account: PlatformAccounts.payoutsInTransit, amount: input.amount },
      { account: providerCashAccount(input.provider), amount: -input.amount },
    ],
  );
}

/** Échec définitif du reversement : le montant revient sur le solde du vendeur. */
export function reversePayout(input: {
  payoutId: string;
  sellerId: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal(
    'payout_reversed',
    `payout_reverse:${input.payoutId}`,
    { payoutId: input.payoutId },
    [
      { account: PlatformAccounts.payoutsInTransit, amount: input.amount },
      { account: sellerPayableAccount(input.sellerId), amount: -input.amount },
    ],
  );
}

/** Frais prélevés par l'agrégateur, connus par webhook ou par le relevé quotidien. */
export function recordProviderFee(input: {
  provider: string;
  reference: string;
  amount: number;
}): Journal {
  assertPositiveAmount(input.amount);
  return journal('provider_fee', `fee:${input.provider}:${input.reference}`, {}, [
    { account: PlatformAccounts.paymentFees, amount: input.amount },
    { account: providerCashAccount(input.provider), amount: -input.amount },
  ]);
}

/**
 * Contrepartie d'une régularisation de rapprochement, choisie par un administrateur :
 *   payment_fees      frais de l'agrégateur non annoncés (ou leur remboursement) ;
 *   platform_funding  argent versé par Zandu sur son compte agrégateur (entrée seulement) ;
 *   suspense          écart encore inexpliqué, mis en attente le temps de l'enquête.
 */
export const ADJUSTMENT_COUNTERPARTS = {
  payment_fees: PlatformAccounts.paymentFees,
  platform_funding: PlatformAccounts.platformFunding,
  suspense: PlatformAccounts.suspense,
} as const;

export type AdjustmentCounterpart = keyof typeof ADJUSTMENT_COUNTERPARTS;

/**
 * Régularisation après un écart de rapprochement : aligne le compte agrégateur du grand livre
 * sur le relevé. `amount` > 0 : l'agrégateur détient plus que nos comptes ; < 0 : moins.
 */
export function adjustProviderCash(input: {
  discrepancyId: string;
  provider: string;
  amount: number;
  counterpart: AdjustmentCounterpart;
}): Journal {
  if (!Number.isSafeInteger(input.amount) || input.amount === 0) {
    throw new DomainError('invalid_adjustment', 'Une régularisation porte sur un montant non nul');
  }
  if (input.counterpart === 'platform_funding' && input.amount < 0) {
    throw new DomainError(
      'invalid_adjustment',
      "Un apport de Zandu ne peut qu'ajouter de l'argent chez l'agrégateur",
    );
  }
  return journal('reconciliation_adjustment', `reconciliation:${input.discrepancyId}`, {}, [
    { account: providerCashAccount(input.provider), amount: input.amount },
    { account: ADJUSTMENT_COUNTERPARTS[input.counterpart], amount: -input.amount },
  ]);
}
