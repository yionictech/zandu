import { randomInt } from 'node:crypto';

/**
 * Fournisseur de recharges et de factures (agrégateur de services). Tant qu'aucun contrat n'est
 * signé, le simulateur répond : il rend un code de compteur pour l'électricité prépayée et
 * refuse les numéros finissant par 99 et les références finissant par 000 (pour tester les
 * remboursements). Chaque demande porte l'identifiant de la commande : la rejouer ne paie
 * jamais deux fois.
 */
export interface ServiceRequest {
  orderId: string;
  type: 'airtime' | 'data' | 'bill' | 'insurance';
  operator?: 'mtn' | 'airtel';
  phone?: string;
  bundleId?: string;
  billerId?: string;
  reference?: string;
  amount: number;
}

export type ServiceResult =
  | { status: 'succeeded'; providerRef: string; token: string | null }
  | { status: 'failed'; reason: string };

export interface DigitalServicesProvider {
  readonly code: string;
  lookupBill(
    billerId: string,
    reference: string,
  ): Promise<{ customerName: string; amountDue: number | null } | null>;
  fulfil(request: ServiceRequest): Promise<ServiceResult>;
}

export class DigitalServicesSimulator implements DigitalServicesProvider {
  readonly code = 'simulator';
  private readonly done = new Map<string, ServiceResult>();

  async lookupBill(billerId: string, reference: string) {
    if (reference.endsWith('000')) return null;
    const tail = Number(reference.replace(/\D/g, '').slice(-3) || '0');
    return {
      customerName: `Client ${reference.slice(-4)}`,
      // Eau : montant dû connu ; électricité prépayée et télévision : montant libre.
      amountDue: billerId === 'lcde' ? 5_000 + tail * 10 : null,
    };
  }

  async fulfil(request: ServiceRequest): Promise<ServiceResult> {
    const previous = this.done.get(request.orderId);
    if (previous) return previous;
    let result: ServiceResult;
    if (request.phone?.endsWith('99'))
      result = { status: 'failed', reason: 'Numéro refusé par l’opérateur' };
    else if (request.reference?.endsWith('000'))
      result = { status: 'failed', reason: 'Référence inconnue du facturier' };
    else
      result = {
        status: 'succeeded',
        providerRef: `SIM-${request.orderId.slice(0, 8).toUpperCase()}`,
        token:
          request.billerId === 'e2c-prepaid'
            ? Array.from({ length: 5 }, () => String(randomInt(0, 10_000)).padStart(4, '0')).join(
                '-',
              )
            : null,
      };
    this.done.set(request.orderId, result);
    return result;
  }
}

export const defaultDigitalServices = new DigitalServicesSimulator();
