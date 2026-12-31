import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { isDeployed } from './config.js';
import type { AppContext } from './context.js';
import { errorHandler } from './lib/errors.js';
import { adminRoutes } from './modules/admin/admin.routes.js';
import { commissionRuleRoutes } from './modules/admin/commission-rules.routes.js';
import { staffRoutes } from './modules/admin/staff.routes.js';
import { supportRoutes } from './modules/support/support.routes.js';
import { backofficeRoutes } from './modules/support/backoffice.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { catalogRoutes } from './modules/catalog/catalog.routes.js';
import { checkoutRoutes } from './modules/checkout/checkout.routes.js';
import { parcelRoutes } from './modules/parcels/parcels.routes.js';
import { loyaltyRoutes } from './modules/loyalty/loyalty.routes.js';
import { rideRoutes } from './modules/rides/rides.routes.js';
import { errandRoutes } from './modules/errands/errands.routes.js';
import { serviceRoutes } from './modules/services/services.routes.js';
import { pharmacyRoutes } from './modules/pharmacies/pharmacies.routes.js';
import { refillRoutes } from './modules/refills/refills.routes.js';
import { laundryRoutes } from './modules/laundry/laundry.routes.js';
import { busRoutes } from './modules/bus/bus.routes.js';
import { eventsRoutes } from './modules/events/events.routes.js';
import { rentalsRoutes } from './modules/rentals/rentals.routes.js';
import { potsRoutes } from './modules/pots/pots.routes.js';
import { lessonsRoutes } from './modules/lessons/lessons.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { farmsRoutes } from './modules/farms/farms.routes.js';
import { proceduresRoutes } from './modules/procedures/procedures.routes.js';
import { insuranceRoutes, insurerRoutes } from './modules/insurance/insurance.routes.js';
import { prescriptionRoutes } from './modules/prescriptions/prescriptions.routes.js';
import { wholesaleRoutes } from './modules/wholesale/wholesale.routes.js';
import { staysRoutes } from './modules/stays/stays.routes.js';
import { bookingRoutes } from './modules/bookings/bookings.routes.js';
import { listingRoutes } from './modules/listings/listings.routes.js';
import { promotionRoutes } from './modules/seller/promotions.routes.js';
import { productViewRoutes, sellerStatsRoutes } from './modules/seller/stats.routes.js';
import { riderReviewRoutes } from './modules/orders/rider-reviews.routes.js';
import { callRoutes } from './modules/conversations/calls.routes.js';
import { messageRoutes, supportMessageRoutes } from './modules/conversations/messages.routes.js';
import { CopySender } from './modules/notifications/messaging.js';
import { devMessagesRoutes } from './modules/notifications/dev.routes.js';
import { deviceRoutes } from './modules/notifications/devices.routes.js';
import { inboxRoutes } from './modules/notifications/inbox.routes.js';
import {
  DevNotificationSender,
  RoutingNotificationSender,
} from './modules/notifications/sender.js';
import { orderRoutes } from './modules/orders/orders.routes.js';
import { riderRoutes } from './modules/orders/rider.routes.js';
import { withdrawalRoutes } from './modules/payouts/withdrawals.routes.js';
import { reconciliationRoutes } from './modules/reconciliation/reconciliation.routes.js';
import { reportRoutes } from './modules/reports/reports.routes.js';
import { SimulatorProvider } from './modules/payments/simulator.js';
import { simulatorDevRoutes, webhookRoutes } from './modules/payments/webhooks.routes.js';
import { sellerRoutes } from './modules/seller/seller.routes.js';
import { MemoryStorage } from './modules/storage/storage.js';
import { devStorageRoutes, uploadRoutes } from './modules/uploads/uploads.routes.js';
import { accountDeletionRoutes } from './modules/account/deletion.routes.js';

export async function buildApp(
  ctx: AppContext,
  options: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: isDeployed(ctx.config.env) ? 'info' : 'debug',
            // Jamais de jeton de session ni de code dans les journaux.
            redact: ['req.headers.authorization', 'req.headers["x-simulator-signature"]'],
          },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });
  app.decorateRequest('user', null);
  app.setErrorHandler(errorHandler);
  // Tolérant : un POST sans corps mais avec « Content-Type: application/json » (fréquent chez
  // certains clients HTTP) est traité comme un corps vide plutôt que rejeté.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    if (body === '') return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(
        Object.assign(new Error('Corps JSON invalide'), { statusCode: 400, code: 'invalid_json' }),
        undefined,
      );
    }
  });
  // Les applications natives n'envoient pas d'en-tête Origin ; le web et le back-office si.
  await app.register(cors, {
    origin: ctx.config.corsOrigins ?? true,
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    maxAge: 600,
  });

  app.get('/health', async () => {
    await ctx.pool.query('SELECT 1');
    return { status: 'ok' };
  });

  await app.register(authRoutes(ctx));
  await app.register(catalogRoutes(ctx));
  await app.register(sellerRoutes(ctx));
  await app.register(uploadRoutes(ctx));
  await app.register(checkoutRoutes(ctx));
  await app.register(orderRoutes(ctx));
  await app.register(riderRoutes(ctx));
  await app.register(withdrawalRoutes(ctx));
  await app.register(adminRoutes(ctx));
  await app.register(commissionRuleRoutes(ctx));
  await app.register(staffRoutes(ctx));
  await app.register(reportRoutes(ctx));
  await app.register(reconciliationRoutes(ctx));
  await app.register(supportRoutes(ctx));
  await app.register(backofficeRoutes(ctx));
  await app.register(webhookRoutes(ctx));
  await app.register(deviceRoutes(ctx));
  await app.register(inboxRoutes(ctx));
  await app.register(accountDeletionRoutes(ctx));
  await app.register(messageRoutes(ctx));
  await app.register(callRoutes(ctx));
  await app.register(riderReviewRoutes(ctx));
  await app.register(productViewRoutes(ctx));
  await app.register(sellerStatsRoutes(ctx));
  await app.register(promotionRoutes(ctx));
  await app.register(parcelRoutes(ctx));
  await app.register(loyaltyRoutes(ctx));
  await app.register(rideRoutes(ctx));
  await app.register(errandRoutes(ctx));
  await app.register(serviceRoutes(ctx));
  await app.register(bookingRoutes(ctx));
  await app.register(busRoutes(ctx));
  await app.register(pharmacyRoutes(ctx));
  await app.register(refillRoutes(ctx));
  await app.register(laundryRoutes(ctx));
  await app.register(eventsRoutes(ctx));
  await app.register(staysRoutes(ctx));
  await app.register(rentalsRoutes(ctx));
  await app.register(potsRoutes(ctx));
  await app.register(lessonsRoutes(ctx));
  await app.register(healthRoutes(ctx));
  await app.register(farmsRoutes(ctx));
  await app.register(proceduresRoutes(ctx));
  await app.register(insuranceRoutes(ctx));
  await app.register(insurerRoutes(ctx));
  await app.register(prescriptionRoutes(ctx));
  await app.register(wholesaleRoutes(ctx));
  await app.register(listingRoutes(ctx));
  await app.register(supportMessageRoutes(ctx));

  const messaging =
    ctx.notifier instanceof RoutingNotificationSender ? ctx.notifier.messaging : ctx.notifier;
  const inbox = messaging instanceof CopySender ? messaging.copy : messaging;
  if (ctx.config.env !== 'production' && inbox instanceof DevNotificationSender) {
    // En recette, l'API est en ligne : les codes ne se lisent qu'avec la clé de recette.
    await app.register(devMessagesRoutes(inbox, ctx.pool, ctx.config.recetteKey));
  }
  if (ctx.config.env !== 'production' && ctx.storage instanceof MemoryStorage) {
    await app.register(devStorageRoutes(ctx.storage));
  }
  if (ctx.config.env !== 'production' && ctx.providers.has('simulator')) {
    const simulator = ctx.providers.get('simulator');
    if (simulator instanceof SimulatorProvider)
      await app.register(simulatorDevRoutes(ctx, simulator));
  }
  return app;
}
