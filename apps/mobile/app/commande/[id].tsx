import type { Order } from '@zandu/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Lock, Package as PackageIcon, Phone, Star } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useStartCall } from '../../src/call/useStartCall';
import { MessagesButton } from '../../src/ui/MessagesButton';
import { Text } from '../../src/ui/Text';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone, formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Amount, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { statusColor } from '../../src/status';
import { LiveMap } from '../../src/ui/LiveMap';
import { Timeline } from '../../src/ui/Timeline';
import { CodeInput } from '../../src/ui/CodeInput';
import { QrCode } from '../../src/ui/QrCode';
import { formatDay } from '../../src/stayDates';
import {
  appointmentCancellable,
  lessonCancellable,
  rentalCancellable,
  stayCancellable,
} from '@zandu/domain';
import { DEMO, SERVER_PICKER } from '../../src/config';
import { apiUrl, fetchOnServer, recetteHeaders } from '../../src/server';

const CODE_PENDING = [
  'paid',
  'preparing',
  'ready_for_pickup',
  'in_delivery',
  'awaiting_collection',
];

type Tag = 'conforme' | 'livreur_ponctuel' | 'bien_emballe';
const TAGS: Tag[] = ['conforme', 'livreur_ponctuel', 'bien_emballe'];

type RiderTag = 'ponctuel' | 'poli' | 'soigneux' | 'en_retard' | 'impoli' | 'colis_abime';
const GOOD: RiderTag[] = ['ponctuel', 'poli', 'soigneux'];
const BAD: RiderTag[] = ['en_retard', 'impoli', 'colis_abime'];

/** « Notez votre livreur » : après une remise à domicile, une fois (vu du livreur et du support). */
function RiderReviewForm({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<RiderTag[]>([]);
  const [comment, setComment] = useState('');
  const key = ['order', orderId, 'rider-review'];
  const status = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(await api.GET('/v1/orders/{id}/rider-review', { params: { path: { id: orderId } } })),
  });
  const send = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/orders/{id}/rider-review', {
          params: { path: { id: orderId } },
          body: { rating, tags, ...(comment.trim() ? { comment: comment.trim() } : {}) },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const s = status.data;
  if (!s?.rider || (!s.canRate && !s.review)) return null;
  if (s.review)
    return (
      <Card testID="rider-review-done">
        <Text style={styles.thanks}>{t.riderReview.thanks(s.rider.name, s.review.rating)}</Text>
      </Card>
    );
  const choices = rating === 0 ? [] : rating >= 4 ? GOOD : [...BAD, ...GOOD];
  return (
    <Card testID="rider-review">
      <Text style={styles.cardTitle}>{t.riderReview.title(s.rider.name)}</Text>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => {
              setRating(n);
              setTags([]);
            }}
            accessibilityLabel={`${n} étoiles`}
            style={styles.starTouch}
            testID={`rider-star-${n}`}
          >
            <Star
              size={32}
              color={n <= rating ? colors.brand : colors.faint}
              fill={n <= rating ? colors.brand : 'transparent'}
            />
          </Pressable>
        ))}
      </View>
      {rating > 0 ? (
        <>
          <View style={styles.tags}>
            {choices.map((tag) => (
              <Chip
                key={tag}
                label={t.riderReview.tags[tag]}
                selected={tags.includes(tag)}
                onPress={() =>
                  setTags(
                    tags.includes(tag)
                      ? tags.filter((x) => x !== tag)
                      : tags.length < 3
                        ? [...tags, tag]
                        : tags,
                  )
                }
              />
            ))}
          </View>
          <Field
            label={t.riderReview.comment}
            value={comment}
            onChangeText={setComment}
            maxLength={500}
            multiline
          />
          <Text style={styles.muted}>{t.riderReview.hint}</Text>
          <ErrorText message={send.error ? errorMessage(send.error) : null} />
          <Button
            label={t.riderReview.send}
            onPress={() => send.mutate()}
            loading={send.isPending}
            testID="rider-review-send"
          />
        </>
      ) : null}
    </Card>
  );
}

/** « Notez votre achat » : étoiles, étiquettes et avis (maquette « Colis remis »). */
function ReviewForm({
  orderId,
  item,
  shop,
}: {
  orderId: string;
  item: Order['items'][number];
  shop: string;
}) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<Tag[]>([]);
  const [comment, setComment] = useState('');
  const review = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/order-items/{id}/review', {
          params: { path: { id: item.itemId } },
          body: { rating, tags, ...(comment.trim() ? { comment: comment.trim() } : {}) },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
  });
  if (item.reviewed || review.isSuccess)
    return (
      <Card>
        <Text style={styles.thanks}>{t.orders.rated}</Text>
      </Card>
    );
  return (
    <Card>
      <View style={styles.product}>
        <View style={styles.productIcon}>
          <PackageIcon color={colors.muted} size={22} strokeWidth={1.8} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.cardTitle}>{t.orders.rateTitle}</Text>
          <Text style={styles.muted} numberOfLines={1}>
            {item.title} · {shop}
          </Text>
        </View>
      </View>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => setRating(n)}
            accessibilityLabel={`${n} étoiles`}
            style={styles.starTouch}
          >
            <Star
              size={32}
              color={n <= rating ? colors.brand : colors.faint}
              fill={n <= rating ? colors.brand : 'transparent'}
            />
          </Pressable>
        ))}
      </View>
      {rating > 0 ? (
        <>
          <View style={styles.tags}>
            {TAGS.map((tag) => (
              <Chip
                key={tag}
                label={t.reviewTags[tag]}
                selected={tags.includes(tag)}
                onPress={() =>
                  setTags(tags.includes(tag) ? tags.filter((x) => x !== tag) : [...tags, tag])
                }
              />
            ))}
          </View>
          <Field
            label={t.orders.commentPlaceholder}
            value={comment}
            onChangeText={setComment}
            placeholder="Qu’avez-vous pensé du produit et du vendeur ?"
            multiline
          />
          <ErrorText message={review.error ? errorMessage(review.error) : null} />
          <Button
            label={t.orders.sendReview}
            onPress={() => review.mutate()}
            loading={review.isPending}
          />
        </>
      ) : null}
    </Card>
  );
}

/**
 * Livreur en route (docs/ux/03 §15) : son prénom, le bouton pour l'appeler et sa dernière
 * position sur la carte, rafraîchie toutes les 8 s.
 */
function RiderOnTheWay({ orderId }: { orderId: string }) {
  const startCall = useStartCall(orderId);
  const tracking = useQuery({
    queryKey: ['order', orderId, 'tracking'],
    queryFn: async () =>
      unwrap(await api.GET('/v1/orders/{id}/tracking', { params: { path: { id: orderId } } })),
    refetchInterval: 8_000,
  });
  const tr = tracking.data;
  if (!tr?.onTheWay || !tr.rider) return null;
  const rider = tr.rider;
  return (
    <Card testID="rider-on-the-way">
      <View style={styles.riderRow}>
        <View style={styles.flex}>
          <Eyebrow color={colors.waiting}>{t.orders.riderComing}</Eyebrow>
          <Text style={styles.body}>{rider.name}</Text>
          <Pressable
            onPress={() => void Linking.openURL(`tel:${rider.phone}`)}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={styles.normalCall}>{t.calls.normalCall}</Text>
          </Pressable>
        </View>
        <Pressable
          onPress={() => startCall.mutate('rider')}
          accessibilityRole="button"
          accessibilityLabel={`${t.orders.callRider} ${rider.name}`}
          style={styles.callRider}
          testID="call-rider"
        >
          <Phone color={colors.onBrand} size={20} strokeWidth={2} />
        </Pressable>
      </View>
      {tr.position ? (
        <>
          {tr.etaMinutes ? (
            <Text style={styles.eta} testID="rider-eta">
              {t.orders.eta(tr.etaMinutes)}
            </Text>
          ) : null}
          <LiveMap
            lat={tr.position.lat}
            lng={tr.position.lng}
            other={tr.destination ? { point: tr.destination, pin: 'home' } : null}
            label={t.orders.riderComing}
            testID="rider-map"
          />
          <Text style={styles.muted}>{t.orders.positionAt(timeOf(tr.position.at))}</Text>
        </>
      ) : (
        <Text style={styles.muted}>{t.orders.positionSoon}</Text>
      )}
    </Card>
  );
}

/**
 * Envoi de colis vu par l'expéditeur : où en est la course, le code de retrait du livreur à
 * saisir avant de lui donner le colis, le code de retour s'il le rapporte, et l'annulation
 * (remboursée) tant que le livreur n'a pas le colis.
 */
function ParcelPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const ride = order.kind === 'ride';
  const [code, setCode] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const tracking = useQuery({
    queryKey: ['order', order.id, 'tracking'],
    queryFn: async () =>
      unwrap(await api.GET('/v1/orders/{id}/tracking', { params: { path: { id: order.id } } })),
    refetchInterval: 8_000,
  });
  const act = useMutation({
    mutationFn: async (kind: 'pickup' | 'return' | 'cancel') => {
      const path = { params: { path: { id: order.id } } };
      const params = { ...path, body: { code } };
      if (ride) {
        if (kind === 'cancel') return unwrap(await api.POST('/v1/rides/{id}/cancel', path));
        return kind === 'pickup'
          ? unwrap(await api.POST('/v1/rides/{id}/rider-pickup', params))
          : unwrap(await api.POST('/v1/rides/{id}/rider-return', params));
      }
      if (kind === 'cancel') return unwrap(await api.POST('/v1/parcels/{id}/cancel', path));
      return kind === 'pickup'
        ? unwrap(await api.POST('/v1/parcels/{id}/rider-pickup', params))
        : unwrap(await api.POST('/v1/parcels/{id}/rider-return', params));
    },
    onSuccess: () => {
      setCode('');
      setConfirmCancel(false);
      void tracking.refetch();
      onChange();
    },
    onError: () => setCode(''),
  });
  const parcel = order.parcel;
  const pickup = order.pickupAddress;
  const d = tracking.data;
  const riderExpected = d?.deliveryStatus === 'assigned' && !d.pickupConfirmed;
  const returning = d?.deliveryStatus === 'returning';
  const canCancel = order.status === 'ready_for_pickup' && !d?.pickupConfirmed;
  return (
    <>
      <Card testID="parcel-card">
        <View style={styles.product}>
          <View style={styles.productIcon}>
            <PackageIcon color={colors.brand} size={22} strokeWidth={1.8} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>
              {ride ? t.ride.kind : t.parcel.kind}
              {parcel ? ` · ${t.parcel.sizes[parcel.size].label}` : ''}
            </Text>
            <Text style={styles.muted} numberOfLines={2}>
              {ride && order.trip
                ? t.ride.trip(
                    (order.trip.distanceMeters / 1000).toFixed(1).replace('.', ','),
                    order.trip.etaMinutes,
                  )
                : parcel?.description}
            </Text>
          </View>
        </View>
        {pickup ? (
          <>
            <Eyebrow>{ride ? t.ride.from : t.parcel.from}</Eyebrow>
            <Text style={styles.body}>
              {String(pickup.name)} · {String(pickup.zone ?? '')}
            </Text>
            <Text style={styles.muted}>{String(pickup.landmark)}</Text>
          </>
        ) : null}
        <Text style={styles.muted}>
          {ride
            ? t.ride.smsCode
            : t.parcel.recipientSms(displayPhone(String(order.shippingAddress.phone)))}
        </Text>
        {SERVER_PICKER || DEMO ? (
          <RecipientTestCode
            phone={String(order.shippingAddress.phone)}
            template={ride ? 'ride_code' : 'parcel_recipient_code'}
          />
        ) : null}
      </Card>

      {order.status === 'ready_for_pickup' && d?.deliveryStatus === 'awaiting_assignment' ? (
        <Note icon={Lock} tone="waiting">
          {ride ? t.ride.waiting : t.parcel.waitingRider}
        </Note>
      ) : null}
      {riderExpected || returning ? (
        <Card highlight testID="parcel-code">
          <Eyebrow color={colors.brand}>
            {returning ? t.parcel.returnTitle : ride ? t.ride.driverCode : t.parcel.riderCode}
          </Eyebrow>
          <Text style={styles.muted}>
            {returning
              ? t.parcel.returnHint
              : ride
                ? t.ride.driverCodeHint
                : t.parcel.riderCodeHint}
          </Text>
          <CodeInput
            value={code}
            onChange={setCode}
            length={4}
            label={returning ? t.parcel.returnTitle : t.parcel.riderCode}
            testID="parcel-code-input"
          />
          <ErrorText message={act.error ? errorMessage(act.error) : null} />
          <Button
            label={
              returning ? t.parcel.confirmReturn : ride ? t.ride.confirmCode : t.parcel.confirmCode
            }
            onPress={() => act.mutate(returning ? 'return' : 'pickup')}
            disabled={code.length !== 4}
            loading={act.isPending}
            testID="parcel-code-confirm"
          />
        </Card>
      ) : null}
      {d?.deliveryStatus === 'assigned' && d.pickupConfirmed ? (
        <Note icon={Lock}>{ride ? t.ride.onBoard : t.parcel.handedOver}</Note>
      ) : null}
      {canCancel ? (
        confirmCancel ? (
          <Card>
            <Text style={styles.body}>{t.orders.cancelConfirm}</Text>
            <Button
              label={t.common.confirm}
              onPress={() => act.mutate('cancel')}
              loading={act.isPending}
              testID="parcel-cancel-confirm"
            />
            <Button
              label={t.common.cancel}
              variant="ghost"
              onPress={() => setConfirmCancel(false)}
            />
          </Card>
        ) : (
          <Button
            label={ride ? t.ride.cancel : t.parcel.cancel}
            variant="ghost"
            onPress={() => setConfirmCancel(true)}
            testID="parcel-cancel"
          />
        )
      ) : null}
    </>
  );
}

/** Artisan à domicile : rendez-vous, travail demandé, code de fin de travail à donner. */
function BookingPanel({ order }: { order: Order }) {
  const b = order.booking!;
  const waiting = order.status === 'preparing' || order.status === 'paid';
  return (
    <Card highlight={waiting} testID="booking-card">
      <Eyebrow>{t.booking.slot}</Eyebrow>
      <Text style={styles.cardTitle}>{formatDateTime(b.slotAt)}</Text>
      <Text style={styles.body}>{b.description}</Text>
      <Text style={styles.muted}>{String(order.shippingAddress.landmark)}</Text>
      {waiting ? (
        <>
          <Note icon={Lock}>{t.booking.jobCode}</Note>
          {SERVER_PICKER || DEMO ? (
            <RecipientTestCode
              phone={String(order.shippingAddress.phone)}
              template="booking_code"
            />
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** Hôtel : dates, chambre, adresse ; code d'arrivée par SMS ; annulation jusqu'à 48 h avant. */
function StayPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const s = order.stay!;
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/stays/orders/{id}/cancel', { params: { path: { id: order.id } } }),
      ),
    onSuccess: onChange,
  });
  const waiting = order.status === 'preparing';
  const cancellable = waiting && stayCancellable(s.checkIn, new Date());
  return (
    <>
      <Card highlight={waiting} testID="stay-card">
        <Eyebrow>
          {order.deliveredAt ? t.stays.arrived : waiting ? t.stays.booked : t.stays.title}
        </Eyebrow>
        <Text style={styles.body}>
          {t.stays.range(formatDay(s.checkIn), formatDay(s.checkOut))} ·{' '}
          {t.stays.nightsCount(s.nights)}
        </Text>
        <Text style={styles.muted}>
          {s.rooms} × {s.room} · {t.stays.guestsCount(s.guests)}
        </Text>
        <Text style={styles.muted}>{s.address}</Text>
        {waiting ? (
          <>
            <Note icon={Lock}>{t.stays.code}</Note>
            {SERVER_PICKER || DEMO ? (
              <RecipientTestCode phone={String(order.shippingAddress.phone)} template="stay_code" />
            ) : null}
          </>
        ) : null}
      </Card>
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {cancellable ? (
        <>
          <Text style={styles.muted}>{t.stays.cancelHint}</Text>
          <Button
            label={t.stays.cancel}
            variant="secondary"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="stay-cancel"
          />
        </>
      ) : null}
    </>
  );
}

/** Location de voitures : dates, retrait, code de retrait, caution, annulation 24 h avant. */
function RentalPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const r = order.rental!;
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/rentals/orders/{id}/cancel', { params: { path: { id: order.id } } }),
      ),
    onSuccess: onChange,
  });
  const waiting = order.status === 'preparing' && !r.pickedUpAt;
  const cancellable = waiting && rentalCancellable(r.start, new Date());
  return (
    <>
      <Card highlight={order.status === 'preparing'} testID="rental-card">
        <Eyebrow>
          {order.deliveredAt
            ? t.rentals.returned
            : r.pickedUpAt
              ? t.rentals.pickedUp
              : waiting
                ? t.rentals.booked
                : t.rentals.title}
        </Eyebrow>
        <Text style={styles.body}>
          {t.rentals.range(formatDay(r.start), formatDay(r.end))} · {t.rentals.daysCount(r.days)}
        </Text>
        <Text style={styles.muted}>
          {r.vehicle}
          {r.withDriver ? ` · ${t.rentals.withDriver}` : ''}
        </Text>
        <Text style={styles.muted}>
          {r.agency} · {r.address}
        </Text>
        {r.deposit > 0 && !order.deliveredAt ? (
          <Text style={styles.muted}>{t.rentals.deposit(formatXaf(r.deposit))}</Text>
        ) : null}
        {waiting ? (
          <>
            <Note icon={Lock}>{t.rentals.code}</Note>
            {SERVER_PICKER || DEMO ? (
              <RecipientTestCode
                phone={String(order.shippingAddress.phone)}
                template="rental_code"
              />
            ) : null}
          </>
        ) : null}
      </Card>
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {cancellable ? (
        <>
          <Text style={styles.muted}>{t.rentals.cancelHint}</Text>
          <Button
            label={t.rentals.cancel}
            variant="secondary"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="rental-cancel"
          />
        </>
      ) : null}
    </>
  );
}

/** Rendez-vous médecin payé d'avance : cabinet, heure, patient ; annulation 2 h avant. */
function AppointmentPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const a = order.appointment!;
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/health/appointments/{id}/cancel', {
          params: { path: { id: a.appointmentId } },
        }),
      ),
    onSuccess: onChange,
  });
  const cancellable =
    order.status === 'preparing' && appointmentCancellable(new Date(a.startsAt), new Date());
  return (
    <>
      <Card highlight={order.status === 'preparing'} testID="appointment-card">
        <Eyebrow>{t.health.booked}</Eyebrow>
        <Text style={styles.body}>{formatDateTime(a.startsAt)}</Text>
        <Text style={styles.muted}>
          {a.practitioner} · {a.service}
        </Text>
        <Text style={styles.muted}>
          {a.clinic} · {a.address}
        </Text>
        <Text style={styles.muted}>{a.patient}</Text>
      </Card>
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {cancellable ? (
        <>
          <Text style={styles.muted}>{t.health.cancelHint}</Text>
          <Button
            label={t.health.cancel}
            variant="secondary"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="appointment-cancel"
          />
        </>
      ) : null}
    </>
  );
}

/** Cours : une séance du forfait, élève, lieu, annulation remboursée jusqu'à 24 h avant. */
function LessonPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const l = order.lesson!;
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/lessons/orders/{id}/cancel', { params: { path: { id: order.id } } }),
      ),
    onSuccess: onChange,
  });
  const cancellable =
    order.status === 'preparing' && lessonCancellable(new Date(l.startsAt), new Date());
  return (
    <>
      <Card highlight={order.status === 'preparing'} testID="lesson-card">
        <Eyebrow>{t.lessons.session(l.session, l.sessions)}</Eyebrow>
        <Text style={styles.body}>
          {formatDateTime(l.startsAt)} · {t.lessons.minutes(l.minutes)}
        </Text>
        <Text style={styles.muted}>{t.lessons.with(l.tutor, l.student)}</Text>
        <Text style={styles.muted}>
          {t.lessons.mode[l.mode]} · {l.place}
        </Text>
      </Card>
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {cancellable ? (
        <>
          <Text style={styles.muted}>{t.lessons.cancelHint}</Text>
          <Button
            label={t.lessons.cancel}
            variant="secondary"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="lesson-cancel"
          />
        </>
      ) : null}
    </>
  );
}

/** Billetterie : un QR code par billet, code de secours, annulation jusqu'à 24 h avant. */
function EventPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const e = order.event!;
  const tickets = useQuery({
    queryKey: ['events', 'tickets', order.id],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/events/orders/{id}/tickets', { params: { path: { id: order.id } } }),
      ).items,
    refetchInterval: 20_000,
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/events/orders/{id}/cancel', { params: { path: { id: order.id } } }),
      ),
    onSuccess: onChange,
  });
  const cancellable =
    order.status === 'preparing' &&
    new Date(e.startsAt).getTime() - Date.now() >= 24 * 3_600_000 &&
    !(tickets.data ?? []).some((x) => x.checkedInAt);
  return (
    <>
      <Card testID="event-card">
        <Eyebrow>{formatDateTime(e.startsAt)}</Eyebrow>
        <Text style={styles.body}>
          {e.venue}, {e.city}
        </Text>
        <Text style={styles.muted}>
          {e.tickets.map((x) => `${x.count} × ${x.tier}`).join(' · ')} · {e.organizer}
        </Text>
      </Card>
      {order.status === 'preparing' || order.status === 'delivered' ? (
        <>
          <Eyebrow>{t.events.tickets}</Eyebrow>
          <Note icon={Lock}>{t.events.showQr}</Note>
          {(tickets.data ?? []).map((x, i) => (
            <Card key={x.id} highlight={!x.checkedInAt} testID="event-ticket">
              <View style={styles.footerRow}>
                <Text style={styles.body}>
                  {i + 1}. {x.tier}
                </Text>
                {x.checkedInAt ? <Text style={styles.muted}>{t.events.used}</Text> : null}
              </View>
              <QrCode value={x.qr} testID={`event-qr-${i}`} />
              <Text style={styles.ticketCode} testID={`event-code-${i}`}>
                {t.events.backup(x.code)}
              </Text>
            </Card>
          ))}
        </>
      ) : null}
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {cancellable ? (
        <Button
          label={t.events.cancel}
          variant="secondary"
          onPress={() => cancel.mutate()}
          loading={cancel.isPending}
          testID="event-cancel"
        />
      ) : null}
    </>
  );
}

/** Pressing : étapes du linge (collecte, au pressing, en route, rendu), code de retour. */
function LaundryPanel({ order }: { order: Order }) {
  const l = order.laundry!;
  const returned = order.status === 'delivered' || order.status === 'completed';
  const step = returned
    ? 'returned'
    : l.readyAt
      ? 'on_the_way'
      : l.collectedAt
        ? 'collected'
        : 'to_collect';
  const steps = ['to_collect', 'collected', 'on_the_way', 'returned'];
  const waiting = order.status === 'preparing';
  return (
    <Card highlight={waiting} testID="laundry-card">
      <Eyebrow>{t.laundry.collectAt(formatDateTime(l.collectAt))}</Eyebrow>
      <View style={styles.laundrySteps}>
        {steps.map((s, i) => {
          const reached = steps.indexOf(step) >= i;
          return (
            <View key={s} style={styles.laundryStep}>
              <View style={[styles.laundryDot, reached && styles.laundryDotOn]} />
              <Text
                style={[styles.muted, reached && styles.body]}
                testID={s === step ? 'laundry-step' : undefined}
              >
                {t.laundry.steps[s]}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.muted}>
        {t.laundry.count(l.pieces)} · {l.landmark}
      </Text>
      {l.note ? <Text style={styles.muted}>{l.note}</Text> : null}
      {waiting ? (
        <>
          <Note icon={Lock}>{t.laundry.code}</Note>
          {SERVER_PICKER || DEMO ? (
            <RecipientTestCode
              phone={String(order.shippingAddress.phone)}
              template="laundry_code"
            />
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** Billets de bus : trajet, place et code de chaque passager, annulation jusqu'à 2 h avant. */
function TicketPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const tk = order.ticket!;
  const tickets = useQuery({
    queryKey: ['bus', 'tickets', order.id, order.status],
    queryFn: async () =>
      unwrap(await api.GET('/v1/bus/orders/{id}/tickets', { params: { path: { id: order.id } } }))
        .items,
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/v1/bus/orders/{id}/cancel', { params: { path: { id: order.id } } })),
    onSuccess: onChange,
  });
  const canCancel =
    order.status === 'preparing' && Date.parse(tk.departsAt) - Date.now() > 2 * 3_600_000;
  return (
    <Card highlight={order.status === 'preparing'} testID="ticket-card">
      <Eyebrow>{formatDateTime(tk.departsAt)}</Eyebrow>
      <Text style={styles.cardTitle}>
        {tk.fromCity} → {tk.toCity}
      </Text>
      <Text style={styles.body}>
        {tk.company}
        {tk.busLabel ? ` · ${tk.busLabel}` : ''}
        {tk.travelClass ? ` · ${t.train.classes[tk.travelClass]}` : ''}
      </Text>
      <Text style={styles.muted}>
        {t.bus.departurePoint} : {tk.departurePoint}
      </Text>
      {tickets.data?.length ? (
        <>
          <Eyebrow color={colors.brand}>{t.bus.showCode}</Eyebrow>
          {tickets.data.map((x) => (
            <View key={x.seat} style={styles.row} testID="ticket-line">
              <View style={styles.flex}>
                <Text style={styles.body}>
                  {x.coach && x.place ? t.train.coachSeat(x.coach, x.place) : t.bus.seat(x.seat)}
                </Text>
                <Text style={styles.muted}>
                  {x.name}
                  {x.boardedAt ? ` · ${t.bus.boarded}` : ''}
                </Text>
              </View>
              <Text style={styles.token} selectable testID="ticket-code">
                {x.code}
              </Text>
            </View>
          ))}
        </>
      ) : null}
      {canCancel ? (
        <>
          <Text style={styles.muted}>{tk.travelClass ? t.train.rules : t.bus.rules}</Text>
          <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
          <Button
            label={t.bus.cancel}
            variant="secondary"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="ticket-cancel"
          />
        </>
      ) : null}
    </Card>
  );
}

/** Recharge ou facture : en cours, faite (code du compteur, référence) ou remboursée. */
function ServicePanel({ order }: { order: Order }) {
  const s = order.service!;
  return (
    <Card highlight={order.status === 'completed'} testID="service-card">
      <Text style={styles.cardTitle}>{s.label}</Text>
      {s.phone ? <Text style={styles.muted}>{displayPhone(s.phone)}</Text> : null}
      {s.reference ? (
        <Text style={styles.muted}>
          {s.customerName ? `${s.customerName} · ` : ''}
          {s.reference}
        </Text>
      ) : null}
      {order.status === 'paid' ? (
        <Note icon={Lock} tone="waiting">
          {t.services2.running}
        </Note>
      ) : null}
      {order.status === 'completed' ? (
        <>
          <Text style={styles.body}>{t.services2.done}</Text>
          {s.token ? (
            <>
              <Eyebrow color={colors.brand}>{t.services2.token}</Eyebrow>
              <Text style={styles.token} selectable testID="service-token">
                {s.token}
              </Text>
            </>
          ) : null}
          {s.providerRef ? (
            <Text style={styles.muted}>{t.services2.ref(s.providerRef)}</Text>
          ) : null}
        </>
      ) : null}
      {order.status === 'cancelled' || order.status === 'refunded' ? (
        <Text style={styles.muted}>
          {s.failure ? `${s.failure}. ` : ''}
          {t.services2.failed}
        </Text>
      ) : null}
    </Card>
  );
}

/**
 * Courses au marché vues par le client : la liste et le budget, où en est le livreur, le
 * montant du ticket et sa photo, le reste remboursé ; annulation avant les achats.
 */
function ErrandPanel({ order, onChange }: { order: Order; onChange: () => void }) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const errand = order.errand!;
  const tracking = useQuery({
    queryKey: ['order', order.id, 'tracking'],
    queryFn: async () =>
      unwrap(await api.GET('/v1/orders/{id}/tracking', { params: { path: { id: order.id } } })),
    refetchInterval: 8_000,
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/v1/errands/{id}/cancel', { params: { path: { id: order.id } } })),
    onSuccess: () => {
      setConfirmCancel(false);
      onChange();
    },
  });
  const receipt = useMutation({
    mutationFn: async () =>
      unwrap(await api.GET('/v1/errands/{id}/receipt', { params: { path: { id: order.id } } })),
    onSuccess: ({ url }) => void Linking.openURL(url),
  });
  const d = tracking.data;
  const unused = errand.spent !== null ? errand.budget - errand.spent : 0;
  return (
    <>
      <Card testID="errand-card">
        <View style={styles.product}>
          <View style={styles.productIcon}>
            <PackageIcon color={colors.brand} size={22} strokeWidth={1.8} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.errand.kind}</Text>
            <Text style={styles.muted}>
              {errand.market} · {t.errand.lines(errand.lines.length)}
            </Text>
          </View>
        </View>
        {errand.lines.map((line, i) => (
          <Text key={`${i}-${line}`} style={styles.body}>
            • {line}
          </Text>
        ))}
        {errand.note ? <Text style={styles.muted}>{errand.note}</Text> : null}
        <Text style={styles.muted}>{t.errand.budgetMax(formatXaf(errand.budget))}</Text>
      </Card>
      {errand.spent !== null ? (
        <Card highlight testID="errand-bought">
          <Text style={styles.cardTitle}>{t.errand.bought(formatXaf(errand.spent))}</Text>
          {unused > 0 ? (
            <Text style={styles.muted}>{t.errand.refunded(formatXaf(unused))}</Text>
          ) : null}
          {errand.hasReceipt ? (
            <Button
              label={t.errand.seeReceipt}
              variant="secondary"
              onPress={() => receipt.mutate()}
              loading={receipt.isPending}
              testID="errand-receipt"
            />
          ) : null}
        </Card>
      ) : order.status === 'ready_for_pickup' ? (
        <Note icon={Lock} tone="waiting">
          {d?.deliveryStatus === 'assigned' ? t.errand.shopping : t.errand.waiting}
        </Note>
      ) : null}
      {order.status === 'ready_for_pickup' && errand.spent === null ? (
        confirmCancel ? (
          <Card>
            <Text style={styles.body}>{t.orders.cancelConfirm}</Text>
            <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
            <Button
              label={t.common.confirm}
              onPress={() => cancel.mutate()}
              loading={cancel.isPending}
              testID="errand-cancel-confirm"
            />
            <Button
              label={t.common.cancel}
              variant="ghost"
              onPress={() => setConfirmCancel(false)}
            />
          </Card>
        ) : (
          <Button
            label={t.errand.cancel}
            variant="ghost"
            onPress={() => setConfirmCancel(true)}
            testID="errand-cancel"
          />
        )
      ) : null}
    </>
  );
}

/**
 * Démonstration et APK de test : le SMS du destinataire ne part pas, on le lit dans la boîte de
 * test (comme le code de connexion). Jamais dans la version des stores.
 */
function RecipientTestCode({ phone, template }: { phone: string; template: string }) {
  const [code, setCode] = useState<string | null>(null);
  const read = async () => {
    try {
      const res = await fetchOnServer(
        `${apiUrl()}/dev/messages?recipient=${encodeURIComponent(phone)}`,
        { headers: recetteHeaders() },
      );
      const { items } = (await res.json()) as {
        items: Array<{ template: string; variables: { code?: string } }>;
      };
      setCode(items.find((m) => m.template === template)?.variables.code ?? '—');
    } catch {
      setCode('—');
    }
  };
  return code ? (
    <Text style={styles.body} testID="parcel-recipient-code">
      {t.parcel.recipientCode(code)}
    </Text>
  ) : (
    <Button
      label={t.parcel.readRecipientCode}
      variant="ghost"
      onPress={() => void read()}
      testID="parcel-read-recipient-code"
    />
  );
}

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Brazzaville',
  });

/** Suivi d'une commande : frise, code de remise, confirmation de réception, litige, avis. */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const order = useQuery({
    queryKey: ['order', id],
    queryFn: async () => unwrap(await api.GET('/v1/orders/{id}', { params: { path: { id } } })),
    refetchInterval: 15_000,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['order', id] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  };
  const action = useMutation({
    mutationFn: async (kind: 'cancel' | 'confirm' | 'code') => {
      const params = { params: { path: { id } } };
      if (kind === 'cancel') return unwrap(await api.POST('/v1/orders/{id}/cancel', params));
      if (kind === 'confirm')
        return unwrap(await api.POST('/v1/orders/{id}/confirm-receipt', params));
      return unwrap(await api.POST('/v1/orders/{id}/handover-code', params));
    },
    onSuccess: (_data, kind) => {
      if (kind === 'code') setNotice(t.orders.codeSent);
      setConfirmCancel(false);
      refresh();
    },
  });

  if (order.isPending) return <Loading />;
  if (order.isError)
    return <Failure message={errorMessage(order.error)} onRetry={() => void order.refetch()} />;
  const o = order.data;
  const address = o.shippingAddress;

  // Envoi de colis ou moto-taxi : pas de boutique, panneau dédié.
  const isParcel =
    o.kind === 'parcel' || o.kind === 'ride' || o.kind === 'errand' || o.kind === 'service';
  const count = o.items.reduce((n, i) => n + i.quantity, 0);
  const kindLabel =
    o.kind === 'ride'
      ? t.ride.kind
      : o.kind === 'errand'
        ? t.errand.kind
        : o.kind === 'service'
          ? t.services2.kind
          : t.parcel.kind;
  const summary = isParcel
    ? kindLabel
    : o.kind === 'ticket' && o.ticket
      ? `${o.ticket.fromCity} → ${o.ticket.toCity}`
      : o.kind === 'event' && o.event
        ? t.events.count(o.event.tickets.reduce((n, x) => n + x.count, 0))
        : o.kind === 'stay' && o.stay
          ? t.stays.nightsCount(o.stay.nights)
          : o.kind === 'rental' && o.rental
            ? t.rentals.daysCount(o.rental.days)
            : o.kind === 'lesson' && o.lesson
              ? t.lessons.session(o.lesson.session, o.lesson.sessions)
              : o.kind === 'appointment' && o.appointment
                ? o.appointment.service
                : o.items.length === 1
                  ? `${o.items[0]!.quantity} × ${o.items[0]!.title}`
                  : t.common.items(count);
  const done = o.status === 'delivered' || o.status === 'completed';

  return (
    <Screen
      footer={
        <View style={styles.footerRow}>
          <Text style={styles.footerText} numberOfLines={1}>
            {t.orders.paidLine(summary)}
          </Text>
          <Text style={styles.footerAmount}>{formatXaf(o.total)}</Text>
        </View>
      }
    >
      <Stack.Screen options={{ title: o.publicRef }} />
      <Card style={styles.hero}>
        <Text
          style={[styles.eyebrow, { color: statusColor(o.status) }]}
          testID="order-status"
          accessibilityLabel={t.status[o.status]}
        >
          {(o.kind === 'event' && o.status === 'preparing'
            ? t.events.validStatus
            : t.statusShort[o.status]
          ).toUpperCase()}
        </Text>
        <Text style={styles.headline}>
          {o.kind === 'service' && o.service
            ? o.service.label
            : isParcel
              ? t.parcel.route(
                  String(o.pickupAddress?.zone ?? ''),
                  String(
                    o.kind === 'parcel'
                      ? o.shippingAddress.recipientName
                      : o.shippingAddress.landmark,
                  ),
                )
              : o.kind === 'booking'
                ? t.booking.headline(o.status, o.seller.shopName)
                : o.kind === 'laundry'
                  ? t.laundry.headline(o.status, o.seller.shopName)
                  : o.kind === 'event' && o.event
                    ? t.events.headline(o.status, o.event.title)
                    : o.kind === 'stay' && o.stay
                      ? t.stays.headline(o.status, o.stay.hotel)
                      : o.kind === 'rental' && o.rental
                        ? t.rentals.headline(o.status, o.rental.vehicle)
                        : o.kind === 'lesson' && o.lesson
                          ? t.lessons.headline(o.status, o.lesson.title)
                          : o.kind === 'appointment' && o.appointment
                            ? t.health.headline(o.status, o.appointment.practitioner)
                            : o.kind === 'ticket' && o.ticket
                              ? t.bus.headline(o.status, o.ticket.fromCity, o.ticket.toCity)
                              : t.orders.headline(o.status, o.seller.shopName)}
        </Text>
        <Text style={styles.muted}>
          {isParcel ? kindLabel : o.seller.shopName} · {formatDateTime(o.createdAt)}
        </Text>
      </Card>

      {o.kind === 'booking' && o.booking && o.status !== 'pending_payment' ? (
        <BookingPanel order={o} />
      ) : o.kind === 'laundry' && o.laundry && o.status !== 'pending_payment' ? (
        <LaundryPanel order={o} />
      ) : o.kind === 'event' && o.event && o.status !== 'pending_payment' ? (
        <EventPanel order={o} onChange={refresh} />
      ) : o.kind === 'stay' && o.stay && o.status !== 'pending_payment' ? (
        <StayPanel order={o} onChange={refresh} />
      ) : o.kind === 'rental' && o.rental && o.status !== 'pending_payment' ? (
        <RentalPanel order={o} onChange={refresh} />
      ) : o.kind === 'lesson' && o.lesson && o.status !== 'pending_payment' ? (
        <LessonPanel order={o} onChange={refresh} />
      ) : o.kind === 'appointment' && o.appointment && o.status !== 'pending_payment' ? (
        <AppointmentPanel order={o} onChange={refresh} />
      ) : o.kind === 'ticket' && o.ticket && o.status !== 'pending_payment' ? (
        <TicketPanel order={o} onChange={refresh} />
      ) : o.kind === 'service' && o.service ? (
        <ServicePanel order={o} />
      ) : o.kind === 'errand' && o.errand && o.status !== 'pending_payment' ? (
        <ErrandPanel order={o} onChange={refresh} />
      ) : isParcel && o.status !== 'pending_payment' ? (
        <ParcelPanel order={o} onChange={refresh} />
      ) : null}
      {o.status === 'in_delivery' ? <RiderOnTheWay orderId={o.id} /> : null}
      {o.status === 'pending_payment' || o.kind === 'service' ? null : (
        <MessagesButton orderId={o.id} />
      )}

      {o.status === 'delivered' && o.disputeWindowEndsAt ? (
        <Card>
          <Text style={styles.conformTitle}>{t.orders.conformTitle}</Text>
          <Text style={styles.muted}>
            {t.orders.deadline(formatDateTime(o.disputeWindowEndsAt))}
          </Text>
          <View style={styles.twoButtons}>
            <Button
              label={t.orders.problemShort}
              variant="secondary"
              style={styles.flex}
              onPress={() => router.push(`/litige/${o.id}`)}
            />
            <Button
              label={t.orders.allGood}
              style={styles.flex}
              onPress={() => action.mutate('confirm')}
              loading={action.isPending}
              testID="order-confirm"
            />
          </View>
        </Card>
      ) : null}

      <ErrorText message={action.error ? errorMessage(action.error) : null} />
      {notice ? <Note icon={Lock}>{notice}</Note> : null}

      {done && !isParcel
        ? o.items.map((item) => (
            <ReviewForm key={item.itemId} orderId={o.id} item={item} shop={o.seller.shopName} />
          ))
        : null}
      {done &&
      o.kind !== 'booking' &&
      o.kind !== 'ticket' &&
      o.kind !== 'laundry' &&
      o.kind !== 'event' &&
      o.kind !== 'stay' &&
      o.kind !== 'rental' &&
      o.kind !== 'lesson' &&
      o.kind !== 'appointment' ? (
        <RiderReviewForm orderId={o.id} />
      ) : null}

      {o.kind === 'service' ||
      o.kind === 'booking' ||
      o.kind === 'ticket' ||
      o.kind === 'laundry' ||
      o.kind === 'event' ||
      o.kind === 'stay' ||
      o.kind === 'rental' ||
      o.kind === 'lesson' ||
      o.kind === 'appointment' ? null : (
        <Card>
          <Timeline history={o.history} />
        </Card>
      )}

      {o.kind === 'service' ||
      o.kind === 'booking' ||
      o.kind === 'ticket' ||
      o.kind === 'laundry' ||
      o.kind === 'event' ||
      o.kind === 'stay' ||
      o.kind === 'rental' ||
      o.kind === 'lesson' ||
      o.kind === 'appointment' ? null : (
        <Card>
          <Eyebrow>{t.orders.shippedTo}</Eyebrow>
          <Text style={styles.body}>
            {String(address.recipientName)} · {displayPhone(String(address.phone))}
          </Text>
          <Text style={styles.muted}>{String(address.landmark)}</Text>
        </Card>
      )}

      <Card>
        {o.items.map((item) => (
          <View key={item.itemId} style={styles.row}>
            <Text style={styles.itemTitle} numberOfLines={2}>
              {item.quantity} × {item.title}
            </Text>
            <Text style={styles.value}>{formatXaf(item.lineTotal)}</Text>
          </View>
        ))}
        {o.discountTotal > 0 ? (
          <View style={styles.row} testID="order-discount">
            <Text style={styles.muted}>{t.promo.discount(o.couponCode ?? '')}</Text>
            <Text style={styles.value}>− {formatXaf(o.discountTotal)}</Text>
          </View>
        ) : null}
        {o.kind === 'booking' || o.kind === 'ticket' ? null : (
          <View style={styles.row}>
            <Text style={styles.muted}>{t.orders.deliveryFee}</Text>
            <Text style={styles.value}>{formatXaf(o.deliveryFee)}</Text>
          </View>
        )}
        <View style={[styles.row, styles.totalRow]}>
          <Text style={styles.totalLabel}>{t.orders.total}</Text>
          <Amount value={o.total} size="md" />
        </View>
        {o.pointsUsed > 0 ? (
          <View style={styles.row} testID="order-points">
            <Text style={styles.muted}>{t.loyalty.paidWithPoints}</Text>
            <Text style={styles.value}>− {formatXaf(o.pointsUsed)}</Text>
          </View>
        ) : null}
        {o.refundedAmount > 0 ? (
          <Text style={styles.refund}>Remboursé : {formatXaf(o.refundedAmount)}</Text>
        ) : null}
      </Card>

      {CODE_PENDING.includes(o.status) && !isParcel ? (
        <Button label={t.orders.newCode} variant="ghost" onPress={() => action.mutate('code')} />
      ) : null}

      {o.status === 'paid' ? (
        confirmCancel ? (
          <Card>
            <Text style={styles.body}>{t.orders.cancelConfirm}</Text>
            <Button
              label={t.common.confirm}
              onPress={() => action.mutate('cancel')}
              loading={action.isPending}
            />
            <Button
              label={t.common.cancel}
              variant="ghost"
              onPress={() => setConfirmCancel(false)}
            />
          </Card>
        ) : (
          <Button label={t.orders.cancel} variant="ghost" onPress={() => setConfirmCancel(true)} />
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  ticketCode: {
    color: colors.text,
    fontWeight: '800',
    fontSize: font.body,
    textAlign: 'center',
    letterSpacing: 2,
  },
  laundrySteps: { gap: 6, paddingVertical: 4 },
  laundryStep: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  laundryDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.border },
  laundryDotOn: { backgroundColor: colors.brand },
  eta: { fontSize: font.title, fontWeight: '800', color: colors.text },
  token: { fontSize: 24, fontWeight: '800', color: colors.brand, letterSpacing: 1 },
  riderRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  normalCall: { color: colors.brand, fontWeight: '700', fontSize: font.small, marginTop: 2 },
  callRider: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  hero: { gap: 6, borderColor: colors.brandBorder },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  headline: { fontSize: 22, fontWeight: '800', color: colors.text, lineHeight: 28 },
  muted: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  conformTitle: { fontSize: font.title, fontWeight: '800', color: colors.text },
  twoButtons: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  cardTitle: { color: colors.text, fontWeight: '700', fontSize: font.body },
  product: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  productIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stars: { flexDirection: 'row', justifyContent: 'center' },
  starTouch: { padding: 8 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  thanks: { color: colors.trust, fontSize: font.body, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  itemTitle: { flex: 1, color: colors.text, fontSize: font.small },
  value: { color: colors.text, fontSize: font.small },
  totalRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.sm,
    alignItems: 'center',
  },
  totalLabel: { fontSize: font.body, fontWeight: '700', color: colors.text },
  refund: { color: colors.trust, fontWeight: '700' },
  body: { color: colors.text, fontSize: font.body, fontWeight: '600' },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  footerText: { flex: 1, color: colors.muted, fontSize: font.small },
  footerAmount: { color: colors.text, fontWeight: '700', fontSize: font.small },
});
