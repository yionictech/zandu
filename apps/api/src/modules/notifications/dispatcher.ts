import {
  formatXaf,
  INSURANCE,
  INSURANCE_PLANS,
  PROCEDURES,
  roundDueDate,
  seatLabel,
  type TontineFrequency,
} from '@zandu/domain';
import type { AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { conversationOf } from '../conversations/participants.js';
import { shortName } from '../orders/orders.routes.js';
import { PushTokenInvalidError, type Channel } from './sender.js';
import { PUSH, pushBody, render } from './templates.js';

interface OutboxRow {
  id: number;
  topic: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  attempts: number;
}

interface Message {
  userId: string | null;
  recipient: string;
  channel: Channel;
  template: string;
  variables: Record<string, string>;
  /** Écran de l'application ouvert en touchant la notification. */
  url?: string;
  /** Notification sur le téléphone seulement (message de conversation) : rien sans application. */
  pushOnly?: boolean;
}

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Brazzaville',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const formatDate = (d: Date | null): string => (d ? dateFormat.format(d) : '');

interface OrderInfo {
  public_ref: string;
  total: number;
  items_subtotal: number;
  commission_total: number;
  refunded_amount: number;
  seller_accept_deadline: Date | null;
  dispute_window_ends_at: Date | null;
  buyer_id: string;
  buyer_phone: string;
  seller_user_id: string;
  seller_phone: string;
  kind:
    | 'shop'
    | 'parcel'
    | 'ride'
    | 'errand'
    | 'service'
    | 'booking'
    | 'ticket'
    | 'laundry'
    | 'event'
    | 'stay'
    | 'rental'
    | 'lesson'
    | 'appointment';
  recipient_phone: string;
  sender_name: string | null;
  event_title: string | null;
  stay: { hotel: string; checkIn: string; checkOut: string; nights: number } | null;
  rental: {
    agency: string;
    vehicle: string;
    address: string;
    start: string;
    end: string;
    days: number;
    withDriver: boolean;
    deposit: number;
  } | null;
  appointment: { appointmentId: string; clinic: string } | null;
  lesson: {
    tutor: string;
    title: string;
    student: string;
    place: string;
    startsAt: string;
    session: number;
    sessions: number;
  } | null;
}

/** « 12/01 » : jour et mois d'une date de séjour. */
const frDay = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

async function orderInfo(db: Db, orderId: string): Promise<OrderInfo> {
  const { rows } = await db.query<OrderInfo>(
    `SELECT o.public_ref, o.total, o.items_subtotal, o.commission_total, o.refunded_amount,
            o.seller_accept_deadline, o.dispute_window_ends_at,
            b.id AS buyer_id, b.phone AS buyer_phone, su.id AS seller_user_id, su.phone AS seller_phone,
            o.kind::text AS kind, o.shipping_address->>'phone' AS recipient_phone,
            o.pickup_address->>'name' AS sender_name, o.event->>'title' AS event_title, o.stay,
            o.rental, o.lesson, o.appointment
     FROM orders o
     JOIN users b ON b.id = o.buyer_id
     JOIN seller_profiles s ON s.id = o.seller_id
     JOIN users su ON su.id = s.user_id
     WHERE o.id = $1`,
    [orderId],
  );
  if (!rows[0]) throw new Error(`Commande ${orderId} introuvable`);
  return rows[0];
}

/** Traduit un événement métier en messages (destinataire, canal, modèle). */
async function messagesFor(ctx: AppContext, db: Db, event: OutboxRow): Promise<Message[]> {
  const toBuyer = (
    o: OrderInfo,
    template: string,
    variables: Record<string, string>,
    channel: Channel = 'whatsapp',
  ): Message => ({
    userId: o.buyer_id,
    recipient: o.buyer_phone,
    channel,
    template,
    variables,
    url: `/commande/${event.aggregate_id}`,
  });
  const toSeller = (
    o: OrderInfo,
    template: string,
    variables: Record<string, string>,
  ): Message => ({
    userId: o.seller_user_id,
    recipient: o.seller_phone,
    channel: 'whatsapp',
    template,
    variables,
    url: `/vendeur/commande/${event.aggregate_id}`,
  });
  const support = (message: string): Message[] =>
    ctx.config.supportAlertPhone
      ? [
          {
            userId: null,
            recipient: ctx.config.supportAlertPhone,
            channel: 'whatsapp',
            template: 'support_alert',
            variables: { message },
          },
        ]
      : [];

  /**
   * Envoi de colis : l'expéditeur suit son envoi ; le destinataire, souvent sans compte, reçoit
   * le code de remise et l'arrivée du livreur par SMS. La boutique « Zandu Envois » ne reçoit
   * rien. Messagerie et appels restent ceux de la commande (expéditeur, livreur).
   */
  const parcelMessages = async (o: OrderInfo): Promise<Message[]> => {
    const ref = o.public_ref;
    const sender = o.sender_name ?? 'un client Zandu';
    const toRecipient = (template: string, variables: Record<string, string>): Message => ({
      userId: null,
      recipient: o.recipient_phone,
      channel: 'sms',
      template,
      variables,
    });
    if (o.kind === 'booking') {
      // Artisan à domicile : rendez-vous confirmé ; code à donner à l'artisan, travail fini.
      switch (event.topic) {
        case 'order.paid':
          return [
            toBuyer(o, 'booking_paid', { ref, amount: formatXaf(o.total) }),
            toSeller(o, 'booking_confirmed', { ref, amount: formatXaf(o.items_subtotal) }),
          ];
        case 'order.handover_code':
          return [toBuyer(o, 'booking_code', { ref, code: String(event.payload.code) }, 'sms')];
        case 'order.delivered':
          return [
            toBuyer(o, 'booking_done', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [
            toBuyer(o, 'order_cancelled', { ref, refund }),
            toSeller(o, 'order_cancelled', { ref, refund: '' }),
          ];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'laundry') {
      // Pressing : collecte confirmée, linge collecté, en route (code prêt), rendu.
      switch (event.topic) {
        case 'order.paid':
          return [
            toBuyer(o, 'laundry_paid', { ref, amount: formatXaf(o.total) }),
            toSeller(o, 'laundry_new', { ref, amount: formatXaf(o.items_subtotal) }),
          ];
        case 'order.handover_code':
          return [toBuyer(o, 'laundry_code', { ref, code: String(event.payload.code) }, 'sms')];
        case 'order.laundry_collected':
          return [toBuyer(o, 'laundry_collected', { ref })];
        case 'order.laundry_ready':
          return [toBuyer(o, 'laundry_ready', { ref })];
        case 'order.delivered':
          return [
            toBuyer(o, 'laundry_returned', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [
            toBuyer(o, 'order_cancelled', { ref, refund }),
            toSeller(o, 'order_cancelled', { ref, refund: '' }),
          ];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'appointment' && o.appointment) {
      // Rendez-vous payé d'avance : les messages sont ceux du rendez-vous (comme sur place).
      const id = o.appointment.appointmentId;
      switch (event.topic) {
        case 'order.paid':
          return appointmentMessages(db, 'appointment.booked', id, {});
        case 'order.cancelled':
          return appointmentMessages(db, 'appointment.cancelled', id, {
            refund: o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '',
          });
        case 'order.delivered':
          return [
            toBuyer(o, 'appointment_done', {
              clinic: o.appointment.clinic,
              deadline: formatDate(o.dispute_window_ends_at),
            }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'lesson' && o.lesson) {
      // Cours : payé (une notification par séance), séance faite, payé au professeur, annulé.
      const l = o.lesson;
      const when = formatDate(new Date(l.startsAt));
      const session = l.sessions > 1 ? ` (séance ${l.session}/${l.sessions})` : '';
      switch (event.topic) {
        case 'order.paid':
          // Forfait : un seul message pour toutes les séances, sur la première.
          if (l.session !== 1) return [];
          return [
            toBuyer(o, 'lesson_paid', {
              title: l.title,
              tutor: l.tutor,
              student: l.student,
              when,
              count: String(l.sessions),
            }),
            toSeller(o, 'lesson_new', {
              title: l.title,
              student: l.student,
              when,
              count: String(l.sessions),
              place: l.place,
            }),
          ];
        case 'order.delivered':
          return [
            toBuyer(o, 'lesson_done', {
              title: l.title,
              session,
              deadline: formatDate(o.dispute_window_ends_at),
            }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [
            toBuyer(o, 'lesson_cancelled', { title: l.title, when, refund }, 'sms'),
            toSeller(o, 'lesson_cancelled_tutor', { title: l.title, when, student: l.student }),
          ];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'rental' && o.rental) {
      // Location : payée, code de retrait par SMS, clés remises, retour confirmé, loueur payé.
      const r = o.rental;
      const dates = `du ${frDay(r.start)} au ${frDay(r.end)}`;
      switch (event.topic) {
        case 'order.paid':
          return [
            toBuyer(o, 'rental_paid', {
              ref,
              vehicle: r.vehicle,
              agency: r.agency,
              dates,
              amount: formatXaf(o.total),
              deposit:
                r.deposit > 0 ? ` Caution à régler sur place : ${formatXaf(r.deposit)}.` : '',
            }),
            toSeller(o, 'rental_new', {
              ref,
              vehicle: r.vehicle,
              dates,
              driver: r.withDriver ? ' avec chauffeur' : '',
              amount: formatXaf(o.items_subtotal),
            }),
          ];
        case 'order.handover_code':
          return [
            toBuyer(
              o,
              'rental_code',
              { ref, agency: r.agency, address: r.address, code: String(event.payload.code) },
              'sms',
            ),
          ];
        case 'order.picked_up':
          return [toBuyer(o, 'rental_picked', { ref, vehicle: r.vehicle, end: frDay(r.end) })];
        case 'order.delivered':
          return [
            toBuyer(o, 'rental_returned', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [
            toBuyer(o, 'rental_cancelled', { ref, refund }, 'sms'),
            toSeller(o, 'order_cancelled', { ref, refund: '' }),
          ];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'stay' && o.stay) {
      // Hôtel : réservation payée, code d'arrivée par SMS, arrivée confirmée, hôte payé.
      const dates = `du ${frDay(o.stay.checkIn)} au ${frDay(o.stay.checkOut)}`;
      switch (event.topic) {
        case 'order.paid':
          return [
            toBuyer(o, 'stay_paid', {
              ref,
              hotel: o.stay.hotel,
              dates,
              amount: formatXaf(o.total),
            }),
            toSeller(o, 'stay_new', {
              ref,
              dates,
              nights: String(o.stay.nights),
              amount: formatXaf(o.items_subtotal),
            }),
          ];
        case 'order.handover_code':
          return [
            toBuyer(
              o,
              'stay_code',
              { ref, hotel: o.stay.hotel, code: String(event.payload.code) },
              'sms',
            ),
          ];
        case 'order.delivered':
          return [
            toBuyer(o, 'stay_arrived', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
          ];
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [
            toBuyer(o, 'stay_cancelled', { ref, refund }, 'sms'),
            toSeller(o, 'order_cancelled', { ref, refund: '' }),
          ];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'event') {
      // Billetterie : QR codes dans l'application, codes de secours par SMS.
      switch (event.topic) {
        case 'order.paid': {
          const { rows } = await db.query<{ code: string }>(
            'SELECT code FROM event_tickets WHERE order_id = $1 ORDER BY code',
            [event.aggregate_id],
          );
          const vars = {
            ref,
            event: o.event_title ?? ref,
            count: String(rows.length),
            amount: formatXaf(o.total),
          };
          return [
            toBuyer(o, 'event_paid', { ...vars, codes: rows.map((r) => r.code).join(', ') }, 'sms'),
            toSeller(o, 'event_sold', { ...vars, amount: formatXaf(o.items_subtotal) }),
          ];
        }
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [toBuyer(o, 'event_cancelled', { ref, refund }, 'sms')];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'ticket') {
      // Billet de bus ou de train : un SMS par passager avec sa place et son code d'embarquement.
      switch (event.topic) {
        case 'order.paid': {
          const { rows } = await db.query<{
            name: string;
            phone: string;
            seat: number;
            code: string;
            trip: string;
            travel_class: 'first' | 'second' | null;
          }>(
            `SELECT bt.passenger_name AS name, bt.passenger_phone AS phone, bt.seat, bt.code,
                    o.ticket->>'travelClass' AS travel_class,
                    format('%s → %s, %s', o.ticket->>'fromCity', o.ticket->>'toCity',
                      to_char((o.ticket->>'departsAt')::timestamptz AT TIME ZONE 'Africa/Brazzaville',
                              'DD/MM à HH24"h"MI')) AS trip
             FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
             WHERE bt.order_id = $1 ORDER BY bt.seat`,
            [event.aggregate_id],
          );
          return [
            toBuyer(o, 'ticket_paid', {
              ref,
              amount: formatXaf(o.total),
              count: String(rows.length),
            }),
            toSeller(o, 'ticket_sold', { ref, amount: formatXaf(o.items_subtotal) }),
            ...rows.map((t): Message => ({
              userId: null,
              recipient: t.phone,
              channel: 'sms',
              template: 'ticket_code',
              variables: {
                name: t.name,
                trip: t.trip,
                seat: seatLabel(t.seat, t.travel_class),
                code: t.code,
              },
            })),
          ];
        }
        case 'order.completed':
          return [
            toSeller(o, 'seller_order_completed', {
              ref,
              amount: formatXaf(Number(event.payload.sellerNet ?? 0)),
            }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [toBuyer(o, 'ticket_cancelled', { ref, refund }, 'sms')];
        }
        case 'order.disputed':
          return [toSeller(o, 'seller_dispute_opened', { ref }), ...support(`Litige sur ${ref}`)];
        default:
          return [];
      }
    }
    if (o.kind === 'service') {
      // Recharge ou facture : le résultat (et le code du compteur) arrive par SMS.
      switch (event.topic) {
        case 'order.completed': {
          const { rows } = await db.query<{ label: string; token: string | null }>(
            `SELECT service->>'label' AS label, service->>'token' AS token FROM orders WHERE id = $1`,
            [event.aggregate_id],
          );
          return [
            toBuyer(
              o,
              'service_done',
              { ref, label: rows[0]?.label ?? '', token: rows[0]?.token ?? '' },
              'sms',
            ),
          ];
        }
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [toBuyer(o, 'service_failed', { ref, refund })];
        }
        default:
          return [];
      }
    }
    if (o.kind === 'errand') {
      // Courses au marché : le client reçoit le code de remise et le montant du ticket.
      switch (event.topic) {
        case 'order.paid':
          return [toBuyer(o, 'errand_paid', { ref, amount: formatXaf(o.total) })];
        case 'order.handover_code':
          return [
            toBuyer(o, 'buyer_handover_code', { ref, code: String(event.payload.code) }, 'sms'),
          ];
        case 'order.rider_assigned':
          return [toBuyer(o, 'errand_rider_assigned', { ref, rider: String(event.payload.rider) })];
        case 'order.errand_purchased':
          return [
            toBuyer(o, 'errand_purchased', {
              ref,
              spent: formatXaf(Number(event.payload.spent)),
              unused:
                Number(event.payload.unused) > 0 ? formatXaf(Number(event.payload.unused)) : '',
            }),
          ];
        case 'order.delivered':
          return [
            toBuyer(o, 'buyer_delivered', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
          ];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [toBuyer(o, 'order_cancelled', { ref, refund })];
        }
        case 'order.disputed':
          return support(`Litige ouvert sur les courses ${ref}`);
        default:
          return [];
      }
    }
    if (o.kind === 'ride') {
      // Moto-taxi : le passager est l'acheteur ; son code de fin de course arrive par SMS.
      switch (event.topic) {
        case 'order.paid':
          return [toBuyer(o, 'ride_paid', { ref, amount: formatXaf(o.total) })];
        case 'order.handover_code':
          return [toBuyer(o, 'ride_code', { ref, code: String(event.payload.code) }, 'sms')];
        case 'order.rider_assigned':
          return [toBuyer(o, 'ride_driver_coming', { ref, rider: String(event.payload.rider) })];
        case 'order.delivered':
          return [toBuyer(o, 'ride_done', { ref })];
        case 'order.cancelled': {
          const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
          return [toBuyer(o, 'order_cancelled', { ref, refund })];
        }
        case 'order.disputed':
          return support(`Litige ouvert sur la course ${ref}`);
        default:
          return [];
      }
    }
    switch (event.topic) {
      case 'order.paid':
        return [toBuyer(o, 'parcel_paid', { ref, amount: formatXaf(o.total) })];
      case 'order.rider_assigned':
        return [toBuyer(o, 'parcel_rider_assigned', { ref, rider: String(event.payload.rider) })];
      case 'order.handover_code':
        return [
          toRecipient('parcel_recipient_code', { ref, code: String(event.payload.code), sender }),
        ];
      case 'order.in_delivery':
        return [
          toBuyer(o, 'parcel_picked_up', { ref }),
          toRecipient('parcel_recipient_on_way', { ref, sender }),
        ];
      case 'order.rider_arrived':
        return [toRecipient('parcel_recipient_arrived', { ref })];
      case 'order.delivered':
        return [
          toBuyer(o, 'parcel_delivered', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
        ];
      case 'order.delivery_returning':
        return [
          toBuyer(o, 'parcel_returning', { ref }),
          ...support(
            `Envoi ${ref} non remis (${String(event.payload.reason)}) : retour à l'expéditeur`,
          ),
        ];
      case 'order.cancelled': {
        const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
        return [toBuyer(o, 'order_cancelled', { ref, refund })];
      }
      case 'order.disputed':
        return support(`Litige ouvert sur l'envoi ${ref}`);
      default:
        return [];
    }
  };

  const p = event.payload;
  if (event.topic.startsWith('order.')) {
    const o = await orderInfo(db, event.aggregate_id);
    // Messages et appels : mêmes règles que les commandes (la boutique plateforme n'y est pas).
    if (o.kind !== 'shop' && event.topic !== 'order.message' && event.topic !== 'order.call')
      return parcelMessages(o);
    const ref = o.public_ref;
    switch (event.topic) {
      case 'order.message': {
        const c = await conversationOf(db, event.aggregate_id);
        const { rows } = await db.query<{ body: string; author_role: string; photo: boolean }>(
          `SELECT body, author_role::text AS author_role, photo_key IS NOT NULL AS photo
           FROM order_messages WHERE id = $1`,
          [p.messageId],
        );
        const m = rows[0];
        if (!m) return [];
        const author =
          m.author_role === 'support'
            ? 'Support Zandu'
            : (c.participants.find((x) => x.userId === p.authorId)?.name ?? 'Zandu');
        const text = m.body || (m.photo ? 'Photo' : '');
        const preview = text.length > 120 ? `${text.slice(0, 117)}…` : text;
        return c.participants
          .filter((x) => x.userId !== p.authorId)
          .map((x) => ({
            userId: x.userId,
            recipient: '',
            channel: 'push' as const,
            template: 'order_message',
            variables: { ref, author, preview },
            url: `/messages/${event.aggregate_id}`,
            pushOnly: true,
          }));
      }
      case 'order.call': {
        const { rows } = await db.query<{ caller_id: string; callee_id: string; status: string }>(
          'SELECT caller_id, callee_id, status::text AS status FROM order_calls WHERE id = $1',
          [p.callId],
        );
        const call = rows[0];
        if (!call || call.status !== 'ringing') return [];
        const c = await conversationOf(db, event.aggregate_id);
        const caller = c.participants.find((x) => x.userId === call.caller_id)?.name ?? 'Zandu';
        return [
          {
            userId: call.callee_id,
            recipient: '',
            channel: 'push' as const,
            template: 'incoming_call',
            variables: { ref, caller },
            url: `/appel/${String(p.callId)}`,
            pushOnly: true,
          },
        ];
      }
      case 'order.paid':
        return [
          toBuyer(o, 'buyer_payment_confirmed', { ref, amount: formatXaf(o.total) }),
          toSeller(o, 'seller_new_order', {
            ref,
            amount: formatXaf(o.items_subtotal),
            deadline: formatDate(o.seller_accept_deadline),
          }),
        ];
      case 'order.handover_code':
        // Le code de remise part en SMS : il doit arriver même sans WhatsApp ni données mobiles.
        return [toBuyer(o, 'buyer_handover_code', { ref, code: String(p.code) }, 'sms')];
      case 'order.preparing':
        return [toBuyer(o, 'buyer_order_accepted', { ref })];
      case 'order.in_delivery':
        return [toBuyer(o, 'buyer_in_delivery', { ref })];
      case 'order.rider_arrived':
        // SMS : le client doit être prévenu même sans données mobiles, le livreur l'attend.
        return [toBuyer(o, 'buyer_rider_arrived', { ref }, 'sms')];
      case 'order.delivery_returning':
        return [
          toBuyer(o, 'buyer_delivery_returning', { ref }),
          ...support(
            `Livraison manquée sur ${ref} (${String(p.reason)}) : colis rapporté au vendeur`,
          ),
        ];
      case 'order.awaiting_collection':
        return [toBuyer(o, 'buyer_awaiting_collection', { ref })];
      case 'order.delivered':
        return [
          toBuyer(o, 'buyer_delivered', { ref, deadline: formatDate(o.dispute_window_ends_at) }),
        ];
      case 'order.completed':
        return [
          toSeller(o, 'seller_order_completed', {
            ref,
            amount: formatXaf(Number(p.sellerNet ?? 0)),
          }),
        ];
      case 'order.cancelled': {
        const refund = o.refunded_amount > 0 ? formatXaf(o.refunded_amount) : '';
        return [
          toBuyer(o, 'order_cancelled', { ref, refund }),
          toSeller(o, 'order_cancelled', { ref, refund: '' }),
        ];
      }
      case 'order.disputed':
        return [
          toSeller(o, 'seller_dispute_opened', { ref }),
          ...support(`Litige ouvert sur ${ref}`),
        ];
      case 'order.dispute_reminder':
        return [
          toSeller(o, 'seller_dispute_reminder', {
            ref,
            deadline: formatDate(p.slaDueAt ? new Date(String(p.slaDueAt)) : null),
          }),
        ];
      case 'order.refunded':
        return [];
      default:
        return [];
    }
  }

  switch (event.topic) {
    case 'prescription.submitted':
    case 'prescription.quoted':
    case 'prescription.declined': {
      const { rows } = await db.query<{
        buyer_id: string;
        buyer_phone: string;
        seller_user_id: string;
        seller_phone: string;
        shop_name: string;
        total: number | null;
        reason: string | null;
      }>(
        `SELECT r.buyer_id, bu.phone AS buyer_phone, s.user_id AS seller_user_id,
                su.phone AS seller_phone, s.shop_name,
                (r.quote_total + coalesce(r.delivery_fee, 0))::int AS total, r.decline_reason AS reason
         FROM prescription_requests r JOIN users bu ON bu.id = r.buyer_id
         JOIN seller_profiles s ON s.id = r.seller_id JOIN users su ON su.id = s.user_id
         WHERE r.id = $1`,
        [event.aggregate_id],
      );
      const r = rows[0];
      if (!r) return [];
      if (event.topic === 'prescription.submitted')
        return [
          {
            userId: r.seller_user_id,
            recipient: r.seller_phone,
            channel: 'sms',
            template: 'prescription_submitted',
            variables: {},
            url: '/vendeur/ordonnances',
          },
        ];
      return [
        {
          userId: r.buyer_id,
          recipient: r.buyer_phone,
          channel: 'sms',
          template:
            event.topic === 'prescription.quoted' ? 'prescription_quoted' : 'prescription_declined',
          variables: {
            shop: r.shop_name,
            amount: r.total ? formatXaf(r.total) : '',
            reason: r.reason ?? '',
          },
          url: '/ordonnances',
        },
      ];
    }
    case 'booking.requested':
    case 'booking.quoted':
    case 'booking.declined': {
      const { rows } = await db.query<{
        buyer_id: string;
        buyer_phone: string;
        seller_user_id: string;
        seller_phone: string;
        title: string;
        amount: number | null;
        slot_at: Date | null;
      }>(
        `SELECT b.buyer_id, bu.phone AS buyer_phone, s.user_id AS seller_user_id,
                su.phone AS seller_phone, p.title, b.quote_amount::int AS amount, b.slot_at
         FROM booking_requests b JOIN users bu ON bu.id = b.buyer_id
         JOIN seller_profiles s ON s.id = b.seller_id JOIN users su ON su.id = s.user_id
         JOIN products p ON p.id = b.product_id WHERE b.id = $1`,
        [event.aggregate_id],
      );
      const b = rows[0];
      if (!b) return [];
      if (event.topic === 'booking.requested')
        return [
          {
            userId: b.seller_user_id,
            recipient: b.seller_phone,
            channel: 'whatsapp',
            template: 'booking_requested',
            variables: { title: b.title },
            url: '/vendeur/devis',
          },
        ];
      return [
        {
          userId: b.buyer_id,
          recipient: b.buyer_phone,
          channel: 'whatsapp',
          template: event.topic === 'booking.quoted' ? 'booking_quoted' : 'booking_declined',
          variables: {
            title: b.title,
            amount: b.amount ? formatXaf(b.amount) : '',
            slot: formatDate(b.slot_at),
          },
          url: '/devis',
        },
      ];
    }
    case 'appointment.booked':
    case 'appointment.reminder':
    case 'appointment.cancelled':
      return appointmentMessages(db, event.topic, event.aggregate_id, p);
    case 'insurance.claim_submitted': {
      // Nouveau sinistre : chaque compte assureur actif est prévenu (lien vers le back-office).
      const { rows } = await db.query<{
        id: string;
        phone: string;
        plan_id: string;
        amount: number;
      }>(
        `SELECT u.id, u.phone, p.plan_id, c.amount::int AS amount
         FROM insurance_claims c JOIN insurance_policies p ON p.id = c.policy_id
         CROSS JOIN users u
         WHERE c.id = $1 AND 'insurer' = ANY(u.roles) AND u.status = 'active'`,
        [event.aggregate_id],
      );
      return rows.map((r) => ({
        userId: r.id,
        recipient: r.phone,
        channel: 'sms' as const,
        template: 'insurance_claim_submitted',
        variables: {
          plan: INSURANCE_PLANS.find((x) => x.id === r.plan_id)?.name ?? r.plan_id,
          amount: formatXaf(r.amount),
        },
        url: `/sinistres/${event.aggregate_id}`,
      }));
    }
    case 'insurance.claim_decided':
    case 'insurance.claim_paid': {
      const { rows } = await db.query<{
        user_id: string;
        phone: string;
        plan_id: string;
        status: string;
        approved_amount: number | null;
        decision_note: string | null;
        payout_reference: string | null;
      }>(
        `SELECT p.user_id, u.phone, p.plan_id, c.status, c.approved_amount::int AS approved_amount,
                c.decision_note, c.payout_reference
         FROM insurance_claims c JOIN insurance_policies p ON p.id = c.policy_id
         JOIN users u ON u.id = p.user_id WHERE c.id = $1`,
        [event.aggregate_id],
      );
      const r = rows[0];
      if (!r) return [];
      const plan = INSURANCE_PLANS.find((x) => x.id === r.plan_id)?.name ?? r.plan_id;
      const template =
        event.topic === 'insurance.claim_paid'
          ? 'insurance_claim_paid'
          : r.status === 'rejected'
            ? 'insurance_claim_rejected'
            : 'insurance_claim_accepted';
      return [
        {
          userId: r.user_id,
          recipient: r.phone,
          channel: 'sms',
          template,
          variables: {
            plan,
            amount: formatXaf(r.approved_amount ?? 0),
            note: r.decision_note ?? '',
            reference: r.payout_reference ?? '',
          },
          url: '/assurances',
        },
      ];
    }
    case 'insurance.due': {
      const { rows } = await db.query<{
        user_id: string;
        phone: string;
        plan_id: string;
        paid_until: string;
      }>(
        `SELECT p.user_id, u.phone, p.plan_id, to_char(p.paid_until, 'DD/MM/YYYY') AS paid_until
         FROM insurance_policies p JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
        [event.aggregate_id],
      );
      const r = rows[0];
      const plan = r && INSURANCE_PLANS.find((x) => x.id === r.plan_id);
      if (!r || !plan) return [];
      return [
        {
          userId: r.user_id,
          recipient: r.phone,
          channel: 'sms',
          template: 'insurance_due',
          variables: {
            plan: plan.name,
            date: r.paid_until,
            amount: formatXaf(plan.monthly),
            grace: String(INSURANCE.graceDays),
          },
          url: '/assurances',
        },
      ];
    }
    case 'procedure.reminder': {
      const { rows } = await db.query<{
        user_id: string;
        phone: string;
        procedure_id: string;
        pieces_done: string[];
        appointment_at: Date;
        place: string;
      }>(
        `SELECT p.user_id, u.phone, p.procedure_id, p.pieces_done, p.appointment_at, p.place
         FROM user_procedures p JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
        [event.aggregate_id],
      );
      const r = rows[0];
      if (!r) return [];
      const guide = PROCEDURES.find((x) => x.id === r.procedure_id);
      if (!guide) return [];
      return [
        {
          userId: r.user_id,
          recipient: r.phone,
          channel: 'sms',
          template: 'procedure_reminder',
          variables: {
            title: guide.title,
            when: formatDate(r.appointment_at),
            place: r.place,
            ready: `${r.pieces_done.length}/${guide.pieces.length}`,
          },
          url: '/demarches',
        },
      ];
    }
    case 'pot.donation':
    case 'pot.closed':
    case 'pot.paid_out':
      return potMessages(db, event.topic, event.aggregate_id, p);
    case 'tontine.joined':
    case 'tontine.started':
    case 'tontine.declared':
    case 'tontine.reminder':
      return tontineMessages(db, event.topic, event.aggregate_id, p);
    case 'loyalty.earned':
    case 'loyalty.referral_bonus': {
      // Points gagnés : une simple nouvelle sur le téléphone (et dans le centre de notifications).
      return [
        {
          userId: event.aggregate_id,
          recipient: '',
          channel: 'push',
          template: event.topic === 'loyalty.earned' ? 'loyalty_earned' : 'loyalty_referral_bonus',
          variables: { points: String(p.points) },
          url: '/fidelite',
          pushOnly: true,
        },
      ];
    }
    case 'payout.succeeded':
    case 'refund.succeeded': {
      const { rows } = await db.query<{ id: string; phone: string }>(
        'SELECT id, phone FROM users WHERE id = $1',
        [p.userId],
      );
      const user = rows[0];
      if (!user) return [];
      const template = event.topic === 'payout.succeeded' ? 'seller_payout_sent' : 'buyer_refunded';
      return [
        {
          userId: user.id,
          recipient: user.phone,
          channel: 'whatsapp',
          template,
          variables: { amount: formatXaf(Number(p.amount)) },
          url: event.topic === 'payout.succeeded' ? '/vendeur/argent' : '/commandes',
        },
      ];
    }
    case 'payment.late_success': {
      const { rows } = await db.query<{ id: string; phone: string }>(
        'SELECT id, phone FROM users WHERE id = $1',
        [p.buyerId],
      );
      const buyer = rows[0];
      const amount = formatXaf(Number(p.amount));
      return [
        ...(buyer
          ? [
              {
                userId: buyer.id,
                recipient: buyer.phone,
                channel: 'whatsapp' as const,
                template: 'buyer_late_payment',
                variables: { amount },
                url: '/commandes',
              },
            ]
          : []),
        ...support(
          `Paiement tardif ${String(p.paymentId)} (${amount}) : remboursement automatique lancé`,
        ),
      ];
    }
    case 'payout.rejected': {
      const { rows } = await db.query<{ id: string; phone: string }>(
        'SELECT id, phone FROM users WHERE id = $1',
        [p.userId],
      );
      return rows[0]
        ? [
            {
              userId: rows[0].id,
              recipient: rows[0].phone,
              channel: 'whatsapp' as const,
              template: 'seller_withdrawal_rejected',
              variables: { amount: formatXaf(Number(p.amount)), reason: String(p.reason) },
              url: '/vendeur/argent',
            },
          ]
        : [];
    }
    case 'alert.support':
      return support(String(p.message));
    case 'refill.due': {
      // Abonnement gaz et eau : « c'est le moment de recommander », notification puis SMS.
      const { rows } = await db.query<{ title: string }>(
        `SELECT p.title FROM refill_subscriptions r JOIN products p ON p.id = r.product_id
         WHERE r.id = $1 AND r.active`,
        [event.aggregate_id],
      );
      const buyer = await db.query<{ phone: string }>('SELECT phone FROM users WHERE id = $1', [
        p.buyerId,
      ]);
      if (!rows[0] || !buyer.rows[0]) return [];
      return [
        {
          userId: String(p.buyerId),
          recipient: buyer.rows[0].phone,
          channel: 'push' as const,
          template: 'refill_due',
          variables: { title: rows[0].title },
          url: `/gaz?due=${event.aggregate_id}`,
        },
      ];
    }
    case 'listing.message': {
      // Petite annonce : notification sur le téléphone du destinataire (pas de numéro montré).
      const { rows } = await db.query<{ body: string; title: string; sender: string | null }>(
        `SELECT m.body, l.title, u.full_name AS sender
         FROM listing_messages m JOIN listings l ON l.id = m.listing_id
         JOIN users u ON u.id = m.sender_id WHERE m.id = $1`,
        [p.messageId],
      );
      const m = rows[0];
      if (!m) return [];
      const preview = m.body.length > 120 ? `${m.body.slice(0, 117)}…` : m.body;
      return [
        {
          userId: String(p.recipientId),
          recipient: '',
          channel: 'push' as const,
          template: 'listing_message',
          variables: {
            author: (m.sender ?? 'Particulier').trim().split(/\s+/)[0]!,
            title: m.title,
            preview,
          },
          url: `/annonces/${event.aggregate_id}/messages?buyerId=${String(p.buyerId)}`,
          pushOnly: true,
        },
      ];
    }
    case 'staff.access': {
      // Par SMS : un changement d'accès doit arriver même sans WhatsApp ni données mobiles.
      const { rows } = await db.query<{ phone: string }>('SELECT phone FROM users WHERE id = $1', [
        p.userId,
      ]);
      return rows[0]
        ? [
            {
              userId: String(p.userId),
              recipient: rows[0].phone,
              channel: 'sms' as const,
              template: 'staff_access',
              variables: { message: String(p.message) },
            },
          ]
        : [];
    }
    default:
      return [];
  }
}

/** Transforme les événements de l'outbox en notifications à envoyer. */
export async function dispatchOutbox(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  return withTx(ctx.pool, async (tx) => {
    const { rows } = await tx.query<OutboxRow>(
      `SELECT id, topic, aggregate_id, payload, attempts FROM outbox_events
       WHERE processed_at IS NULL AND available_at <= $1
       ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [now],
    );
    for (const event of rows) {
      try {
        await tx.query('SAVEPOINT outbox_event');
        for (const m of await messagesFor(ctx, tx, event)) {
          if (m.pushOnly && (m.userId === null || !(await activeDevices(tx, m.userId, now)).length))
            continue;
          // Application installée et connectée : la notification d'abord, WhatsApp en secours.
          const push =
            m.channel === 'whatsapp' &&
            m.userId !== null &&
            PUSH[m.template] !== undefined &&
            (await activeDevices(tx, m.userId, now)).length > 0;
          await tx.query(
            `INSERT INTO notifications
               (user_id, recipient, channel, template, variables, outbox_id, data, fallback_channel)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              m.userId,
              m.recipient,
              push ? 'push' : m.channel,
              m.template,
              m.variables,
              event.id,
              m.url ? { url: m.url } : {},
              push ? m.channel : null,
            ],
          );
        }
        await tx.query('UPDATE outbox_events SET processed_at = $2 WHERE id = $1', [event.id, now]);
        await tx.query('RELEASE SAVEPOINT outbox_event');
      } catch (error) {
        await tx.query('ROLLBACK TO SAVEPOINT outbox_event');
        const retryAt = new Date(now.getTime() + 60_000 * 2 ** Math.min(event.attempts, 6));
        await tx.query(
          'UPDATE outbox_events SET attempts = attempts + 1, last_error = $2, available_at = $3 WHERE id = $1',
          [event.id, String(error), retryAt],
        );
      }
    }
    return rows.length;
  });
}

/** Jetons des téléphones connectés d'un utilisateur (session ouverte, jeton valide). */
async function activeDevices(db: Db, userId: string, now: Date): Promise<string[]> {
  const { rows } = await db.query<{ token: string }>(
    `SELECT d.token FROM push_devices d JOIN sessions s ON s.id = d.session_id
     WHERE d.user_id = $1 AND d.disabled_at IS NULL AND s.revoked_at IS NULL AND s.expires_at > $2
     ORDER BY d.last_seen_at DESC LIMIT 5`,
    [userId, now],
  );
  return rows.map((r) => r.token);
}

interface QueuedNotification {
  id: string;
  user_id: string | null;
  recipient: string;
  channel: Channel;
  template: string;
  variables: Record<string, string>;
  outbox_id: number | null;
  data: Record<string, string>;
  fallback_channel: Channel | null;
}

/** Le même message par le canal de secours (WhatsApp, lui-même doublé par SMS s'il échoue). */
async function fallBack(db: Db, n: QueuedNotification): Promise<void> {
  await db.query(
    `INSERT INTO notifications (user_id, recipient, channel, template, variables, outbox_id, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [n.user_id, n.recipient, n.fallback_channel, n.template, n.variables, n.outbox_id, n.data],
  );
  await db.query('UPDATE notifications SET fallback_done = true WHERE id = $1', [n.id]);
}

/**
 * Notification envoyée à chaque téléphone connecté de l'utilisateur. Si aucun ne la reçoit
 * (pas de téléphone, jetons refusés), le message part tout de suite par le canal de secours.
 */
async function sendPush(ctx: AppContext, db: Db, n: QueuedNotification, now: Date): Promise<void> {
  const tokens = n.user_id ? await activeDevices(db, n.user_id, now) : [];
  const text = render(n.template, n.variables);
  let delivered = 0;
  const errors: string[] = [];
  for (const token of tokens) {
    try {
      await ctx.notifier.send({
        channel: 'push',
        recipient: token,
        template: n.template,
        variables: n.variables,
        text: pushBody(text),
        title: PUSH[n.template]?.title ?? 'Zandu',
        data: { ...n.data, notificationId: n.id },
      });
      delivered++;
    } catch (error) {
      errors.push(String(error));
      if (error instanceof PushTokenInvalidError) {
        await db.query('UPDATE push_devices SET disabled_at = $2 WHERE token = $1', [token, now]);
      }
    }
  }
  if (delivered > 0) {
    const fallbackAt = PUSH[n.template]?.fallback
      ? new Date(now.getTime() + ctx.config.pushFallbackMinutes * 60_000)
      : null;
    await db.query(
      `UPDATE notifications SET status = 'sent', sent_at = $2, fallback_at = $3 WHERE id = $1`,
      [n.id, now, fallbackAt],
    );
    return;
  }
  await db.query(`UPDATE notifications SET status = 'failed', error = $2 WHERE id = $1`, [
    n.id,
    errors.join(' ; ') || 'Aucun téléphone connecté',
  ]);
  if (n.fallback_channel) await fallBack(db, n);
}

/** Envoie les notifications en file. Repli SMS si WhatsApp échoue. */
export async function sendNotifications(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  return withTx(ctx.pool, async (tx) => {
    const { rows } = await tx.query<QueuedNotification>(
      `SELECT id, user_id, recipient, channel, template, variables, outbox_id, data, fallback_channel
       FROM notifications
       WHERE status = 'queued' ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
    );
    for (const n of rows) {
      if (n.channel === 'push') {
        await sendPush(ctx, tx, n, now);
        continue;
      }
      try {
        const { providerRef } = await ctx.notifier.send({
          channel: n.channel,
          recipient: n.recipient,
          template: n.template,
          variables: n.variables,
          text: render(n.template, n.variables),
        });
        await tx.query(
          `UPDATE notifications SET status = 'sent', sent_at = $2, provider_ref = $3 WHERE id = $1`,
          [n.id, now, providerRef ?? null],
        );
      } catch (error) {
        await tx.query(`UPDATE notifications SET status = 'failed', error = $2 WHERE id = $1`, [
          n.id,
          String(error),
        ]);
        if (n.channel === 'whatsapp') {
          await tx.query(
            `INSERT INTO notifications (user_id, recipient, channel, template, variables, outbox_id)
             VALUES ($1, $2, 'sms', $3, $4, $5)`,
            [n.user_id, n.recipient, n.template, n.variables, n.outbox_id],
          );
        }
      }
    }
    return rows.length;
  });
}

/**
 * Notification importante restée sans suite : ni ouverte, ni reçue application ouverte, ni
 * suivie d'une visite dans l'application depuis son envoi. Elle part alors par WhatsApp/SMS.
 */
export async function pushFallbacks(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  return withTx(ctx.pool, async (tx) => {
    const { rows } = await tx.query<QueuedNotification & { seen: boolean }>(
      `SELECT n.id, n.user_id, n.recipient, n.channel, n.template, n.variables, n.outbox_id,
              n.data, n.fallback_channel,
              EXISTS (SELECT 1 FROM sessions s
                      WHERE s.user_id = n.user_id AND s.last_seen_at > n.sent_at) AS seen
       FROM notifications n
       WHERE n.fallback_at <= $1 AND n.acked_at IS NULL AND NOT n.fallback_done
       ORDER BY n.fallback_at LIMIT 50 FOR UPDATE OF n SKIP LOCKED`,
      [now],
    );
    for (const n of rows) {
      if (n.seen) {
        await tx.query('UPDATE notifications SET fallback_done = true WHERE id = $1', [n.id]);
      } else {
        await fallBack(tx, n);
      }
    }
    return rows.length;
  });
}

/** L'application signale une notification reçue (ouverte) : plus besoin de la doubler. */
export async function ackNotification(
  ctx: AppContext,
  userId: string,
  id: string,
): Promise<boolean> {
  const { rowCount } = await ctx.pool.query(
    `UPDATE notifications SET acked_at = coalesce(acked_at, $3)
     WHERE id = $1 AND user_id = $2 AND channel = 'push'`,
    [id, userId, ctx.clock.now()],
  );
  return rowCount === 1;
}

/** Rendez-vous médecin (payé d'avance ou sur place) : confirmation, rappel, annulation. */
async function appointmentMessages(
  db: Db,
  topic: string,
  appointmentId: string,
  p: Record<string, unknown>,
): Promise<Message[]> {
  const { rows } = await db.query<{
    patient_id: string;
    patient_phone: string;
    patient_name: string;
    clinic_user_id: string;
    clinic_phone: string;
    clinic: string;
    practitioner: string;
    address: string;
    service: string;
    starts_at: Date;
    pay: string;
    price: number;
  }>(
    `SELECT a.patient_id, u.phone AS patient_phone, a.patient_name, s.user_id AS clinic_user_id,
            cu.phone AS clinic_phone, s.shop_name AS clinic, p.practitioner, p.address,
            sv.title AS service, a.starts_at, a.pay, sv.price::int AS price
     FROM appointments a
     JOIN users u ON u.id = a.patient_id
     JOIN seller_profiles s ON s.id = a.seller_id
     JOIN users cu ON cu.id = s.user_id
     JOIN clinic_profiles p ON p.seller_id = a.seller_id
     JOIN clinic_services sv ON sv.id = a.service_id
     WHERE a.id = $1`,
    [appointmentId],
  );
  const a = rows[0];
  if (!a) return [];
  const when = formatDate(a.starts_at);
  const patient = (template: string, variables: Record<string, string>, channel = 'sms') => ({
    userId: a.patient_id,
    recipient: a.patient_phone,
    channel: channel as 'sms' | 'whatsapp' | 'push',
    template,
    variables,
    url: '/sante/rendez-vous',
  });
  const clinic = (template: string, variables: Record<string, string>) => ({
    userId: a.clinic_user_id,
    recipient: a.clinic_phone,
    channel: 'push' as const,
    template,
    variables,
    url: '/vendeur/agenda',
    pushOnly: true,
  });
  switch (topic) {
    case 'appointment.booked':
      return [
        patient('appointment_booked', {
          practitioner: a.practitioner,
          clinic: a.clinic,
          when,
          address: a.address,
          pay: a.pay === 'online' ? 'payé' : `à régler sur place : ${formatXaf(a.price)}`,
        }),
        clinic('appointment_new', { patient: a.patient_name, service: a.service, when }),
      ];
    case 'appointment.reminder':
      return [
        patient('appointment_reminder', {
          practitioner: a.practitioner,
          when,
          address: a.address,
        }),
      ];
    case 'appointment.cancelled':
      return [
        patient('appointment_cancelled', {
          practitioner: a.practitioner,
          when,
          refund: String(p.refund ?? ''),
        }),
        clinic('appointment_cancelled_clinic', { patient: a.patient_name, when }),
      ];
    default:
      return [];
  }
}

async function potMessages(
  db: Db,
  topic: string,
  aggregateId: string,
  p: Record<string, unknown>,
): Promise<Message[]> {
  // pot.paid_out porte l'id du reversement ; les autres, celui de la cagnotte.
  const potId = topic === 'pot.paid_out' ? String(p.potId) : aggregateId;
  const { rows } = await db.query<{
    owner_id: string;
    phone: string;
    title: string;
    code: string;
    collected: number;
    fee_taken: number;
  }>(
    `SELECT p.owner_id, u.phone, p.title, p.code, p.collected::bigint AS collected,
            p.fee_taken::bigint AS fee_taken
     FROM pots p JOIN users u ON u.id = p.owner_id WHERE p.id = $1`,
    [potId],
  );
  const pot = rows[0];
  if (!pot) return [];
  const base = { userId: pot.owner_id, recipient: pot.phone, url: `/cagnotte/${pot.code}` };
  if (topic === 'pot.donation')
    return [
      {
        ...base,
        channel: 'push',
        template: 'pot_donation',
        variables: {
          amount: formatXaf(Number(p.amount)),
          title: pot.title,
          total: formatXaf(Number(pot.collected)),
        },
        pushOnly: true,
      },
    ];
  if (topic === 'pot.closed') {
    if (Number(pot.collected) <= 0) return [];
    const fee = Number(pot.fee_taken);
    return [
      {
        ...base,
        channel: 'whatsapp',
        template: 'pot_closed',
        variables: {
          title: pot.title,
          net: formatXaf(Number(pot.collected) - fee),
          fee: formatXaf(fee),
        },
      },
    ];
  }
  return [
    {
      ...base,
      channel: 'whatsapp',
      template: 'pot_paid_out',
      variables: { amount: formatXaf(Number(p.amount)) },
    },
  ];
}

async function tontineMessages(
  db: Db,
  topic: string,
  tontineId: string,
  p: Record<string, unknown>,
): Promise<Message[]> {
  const { rows: t } = await db.query<{
    name: string;
    amount: number;
    start_date: string | null;
    frequency: TontineFrequency;
    owner_id: string;
  }>(
    `SELECT name, amount::bigint AS amount, to_char(start_date, 'YYYY-MM-DD') AS start_date,
            frequency, owner_id FROM tontines WHERE id = $1`,
    [tontineId],
  );
  const tn = t[0];
  if (!tn) return [];
  const { rows: members } = await db.query<{
    user_id: string;
    phone: string;
    full_name: string | null;
    position: number | null;
  }>(
    `SELECT m.user_id, u.phone, u.full_name, m.position FROM tontine_members m
     JOIN users u ON u.id = m.user_id WHERE m.tontine_id = $1`,
    [tontineId],
  );
  const url = `/tontine/${tontineId}`;
  const name = (id: unknown) =>
    shortName(members.find((m) => m.user_id === id)?.full_name ?? 'Un membre');
  const to = (m: (typeof members)[number], channel: 'push' | 'whatsapp') => ({
    userId: m.user_id,
    recipient: m.phone,
    channel,
    url,
    ...(channel === 'push' ? { pushOnly: true } : {}),
  });
  switch (topic) {
    case 'tontine.joined': {
      const owner = members.find((m) => m.user_id === tn.owner_id);
      if (!owner || owner.user_id === p.userId) return [];
      return [
        {
          ...to(owner, 'push'),
          template: 'tontine_joined',
          variables: { member: name(p.userId), name: tn.name },
        },
      ];
    }
    case 'tontine.started':
      return members
        .filter((m) => m.position !== null && tn.start_date)
        .map((m) => ({
          ...to(m, 'whatsapp'),
          template: 'tontine_started',
          variables: {
            name: tn.name,
            position: String(m.position! + 1),
            date: roundDueDate(tn.start_date!, tn.frequency, m.position!),
          },
        }));
    case 'tontine.declared': {
      const beneficiary = members.find((m) => m.position === Number(p.round));
      if (!beneficiary) return [];
      return [
        {
          ...to(beneficiary, 'push'),
          template: 'tontine_declared',
          variables: {
            payer: name(p.payerId),
            amount: formatXaf(Number(tn.amount)),
            name: tn.name,
          },
        },
      ];
    }
    default: {
      const payer = members.find((m) => m.user_id === p.payerId);
      const beneficiary = members.find((m) => m.position === Number(p.round));
      if (!payer || !beneficiary) return [];
      return [
        {
          ...to(payer, 'whatsapp'),
          template: 'tontine_reminder',
          variables: {
            name: tn.name,
            amount: formatXaf(Number(tn.amount)),
            beneficiary: name(beneficiary.user_id),
            due: String(p.due),
          },
        },
      ];
    }
  }
}
