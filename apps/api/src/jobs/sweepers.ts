import { DomainError } from '@zandu/domain';
import { SYSTEM, type AppContext } from '../context.js';
import { withTx } from '../db/pool.js';
import { processProductMedia } from '../modules/media/media.service.js';
import {
  dispatchOutbox,
  pushFallbacks,
  sendNotifications,
} from '../modules/notifications/dispatcher.js';
import { applyOrderEvent } from '../modules/orders/orders.service.js';
import {
  expireCheckouts,
  expirePayments,
  pollPayments,
} from '../modules/payments/payments.service.js';
import { processRefunds } from '../modules/payments/refunds.service.js';
import { processPayouts, sweepSellerBalances } from '../modules/payouts/payouts.service.js';
import { reconcileStatements } from '../modules/reconciliation/reconciliation.service.js';
import { endSales } from '../modules/seller/promotions.routes.js';
import { runBusDepartures } from '../modules/bus/bus.routes.js';
import { runRefillReminders } from '../modules/refills/refills.routes.js';
import { runLaundryDeadlines } from '../modules/laundry/laundry.routes.js';
import { runEventsHeld } from '../modules/events/events.routes.js';
import { runRentalNoShows } from '../modules/rentals/rentals.routes.js';
import { runPotDeadlines, runTontineReminders } from '../modules/pots/pots.routes.js';
import { runLessonUnconfirmed } from '../modules/lessons/lessons.routes.js';
import {
  runAppointmentReminders,
  runAppointmentUnconfirmed,
} from '../modules/health/health.routes.js';
import { runStayNoShows } from '../modules/stays/stays.routes.js';
import { runProcedureReminders } from '../modules/procedures/procedures.routes.js';
import { runPremiumReminders } from '../modules/insurance/insurance.routes.js';
import { runServices } from '../modules/services/services.routes.js';

/** Échéances de commande : vendeur silencieux (annulation + remboursement), fin de la fenêtre de litige. */
async function orderDeadlines(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; status: string }>(
    `SELECT id, status FROM orders
     WHERE (status = 'paid' AND seller_accept_deadline <= $1)
        OR (status = 'delivered' AND dispute_window_ends_at <= $1)
     ORDER BY id LIMIT 100`,
    [now],
  );
  for (const { id, status } of rows) {
    await withTx(ctx.pool, (tx) =>
      applyOrderEvent(
        ctx,
        tx,
        id,
        { type: status === 'paid' ? 'seller_acceptance_timeout' : 'dispute_window_elapsed' },
        SYSTEM,
      ),
    ).catch((error: unknown) => {
      // Transition déjà faite par une autre instance entre la sélection et le verrou : normal.
      if (!(error instanceof DomainError)) throw error;
    });
  }
  return rows.length;
}

/**
 * Toutes les tâches de fond, dans l'ordre où elles doivent s'enchaîner. Chacune est
 * idempotente et ne traite que ce qui est échu : on peut l'appeler aussi souvent qu'on veut,
 * depuis plusieurs instances (FOR UPDATE SKIP LOCKED + transitions vérifiées).
 */
export const SWEEPERS: ReadonlyArray<[string, (ctx: AppContext) => Promise<number>]> = [
  ['expirePayments', expirePayments],
  ['pollPayments', pollPayments],
  ['expireCheckouts', expireCheckouts],
  // Recharges et factures payées : exécutées aussitôt (avant les échéances de commande).
  ['runServices', runServices],
  // Cars partis : billets « remis » (avant les échéances, qui comptent les 48 h).
  ['runBusDepartures', runBusDepartures],
  ['runEventsHeld', runEventsHeld],
  ['runStayNoShows', runStayNoShows],
  ['runRentalNoShows', runRentalNoShows],
  ['runPotDeadlines', runPotDeadlines],
  ['runTontineReminders', runTontineReminders],
  ['runLessonUnconfirmed', runLessonUnconfirmed],
  ['runAppointmentReminders', runAppointmentReminders],
  // Démarches : rappel la veille du rendez-vous au guichet.
  ['runProcedureReminders', runProcedureReminders],
  // Assurances : rappel 3 jours avant l'échéance.
  ['runPremiumReminders', runPremiumReminders],
  ['runAppointmentUnconfirmed', runAppointmentUnconfirmed],
  ['orderDeadlines', orderDeadlines],
  // Abonnements gaz et eau échus : rappel (envoyé par dispatchOutbox dans la même passe).
  ['runRefillReminders', runRefillReminders],
  // Pressing : linge pas collecté 24 h après le créneau → annulé, remboursé (processRefunds).
  ['runLaundryDeadlines', runLaundryDeadlines],
  ['processRefunds', processRefunds],
  ['sweepSellerBalances', sweepSellerBalances],
  ['processPayouts', processPayouts],
  // Après les reversements et avant l'envoi des messages : une alerte d'écart part dans la passe.
  ['reconcileStatements', reconcileStatements],
  ['dispatchOutbox', dispatchOutbox],
  // Notifications restées sans suite : doublées par WhatsApp/SMS dans la même passe.
  ['pushFallbacks', pushFallbacks],
  ['sendNotifications', sendNotifications],
  // En dernier : le traitement d'image est le plus lent, l'argent et les messages passent avant.
  ['processProductMedia', processProductMedia],
  ['endSales', endSales],
];

export async function runSweepers(
  ctx: AppContext,
  log: (name: string, error: unknown) => void = () => undefined,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [name, sweep] of SWEEPERS) {
    try {
      counts[name] = await sweep(ctx);
    } catch (error) {
      log(name, error);
    }
  }
  return counts;
}
