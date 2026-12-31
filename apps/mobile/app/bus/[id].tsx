import { useMutation, useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Lock, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import {
  displayPhone,
  formatTime as busTime,
  formatXaf,
  isValidCongoPhone,
} from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Amount, Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const MAX = 5;
const dayLong = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'Africa/Brazzaville',
});

/** Un départ : passagers (nom et téléphone de chacun), total, paiement. */
export default function BusTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [passengers, setPassengers] = useState([
    { name: user?.fullName ?? '', phone: user ? displayPhone(user.phone) : '' },
  ]);
  const trip = useQuery({
    queryKey: ['bus', 'trip', id],
    queryFn: async () => unwrap(await api.GET('/v1/bus/trips/{id}', { params: { path: { id } } })),
  });
  const book = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/bus/bookings', {
          body: {
            tripId: id,
            passengers: passengers.map((p) => ({ name: p.name.trim(), phone: p.phone })),
          },
        }),
      ),
    onSuccess: (r) => router.push(`/paiement/${r.checkoutId}`),
  });

  if (!ready || trip.isPending) return <Loading />;
  if (!user) return <Redirect href={{ pathname: '/connexion', params: { next: `/bus/${id}` } }} />;
  if (trip.isError)
    return <Failure message={errorMessage(trip.error)} onRetry={() => void trip.refetch()} />;
  const tr = trip.data;
  const max = Math.min(MAX, tr.seatsLeft);
  const valid = passengers.every((p) => p.name.trim().length >= 2 && isValidCongoPhone(p.phone));
  const set = (i: number, change: Partial<(typeof passengers)[number]>) =>
    setPassengers((list) => list.map((p, j) => (j === i ? { ...p, ...change } : p)));

  return (
    <Screen
      footer={
        <>
          <ErrorText message={book.error ? errorMessage(book.error) : null} />
          <View style={styles.between}>
            <Text style={styles.muted}>{t.bus.total(passengers.length)}</Text>
            <Amount value={tr.fare * passengers.length} size="md" />
          </View>
          <Button
            label={t.bus.pay(formatXaf(tr.fare * passengers.length))}
            onPress={() => book.mutate()}
            disabled={!valid || tr.seatsLeft === 0}
            loading={book.isPending}
            testID="bus-pay"
          />
        </>
      }
    >
      {tr.mode === 'carpool' ? <Stack.Screen options={{ title: t.carpool.title }} /> : null}
      {tr.mode === 'train' ? <Stack.Screen options={{ title: t.train.title }} /> : null}
      <Card highlight>
        <Eyebrow>{dayLong.format(new Date(tr.departsAt))}</Eyebrow>
        <Text style={styles.route} testID="bus-route">
          {tr.fromCity} → {tr.toCity}
        </Text>
        <Text style={styles.time}>
          {busTime(tr.departsAt)} · {t.bus.arrival(busTime(tr.arrivesAt))}
        </Text>
        <Text style={styles.body}>
          {tr.company.name}
          {tr.busLabel ? ` · ${tr.busLabel}` : ''}
        </Text>
        {tr.travelClass ? (
          <Badge
            label={`${t.train.classes[tr.travelClass]} · ${t.train.classHint[tr.travelClass]}`}
            tone="brand"
          />
        ) : null}
        {tr.mode === 'carpool' && tr.company.verified ? (
          <Badge label={t.carpool.verifiedDriver} tone="brand" />
        ) : null}
        <View style={styles.inline}>
          <MapPin color={colors.muted} size={16} />
          <Text style={styles.muted}>{tr.departurePoint}</Text>
        </View>
        <Text style={styles.muted}>
          {formatXaf(tr.fare)} {t.bus.perSeat} · {t.bus.seatsLeft(tr.seatsLeft)}
        </Text>
      </Card>

      <Eyebrow>{t.bus.passengers}</Eyebrow>
      {passengers.map((p, i) => (
        <Card key={i}>
          <View style={styles.between}>
            <Text style={styles.cardTitle}>{t.bus.passenger(i + 1)}</Text>
            {i > 0 ? (
              <Pressable
                onPress={() => setPassengers((list) => list.filter((_, j) => j !== i))}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Text style={styles.link}>{t.bus.remove}</Text>
              </Pressable>
            ) : null}
          </View>
          <Field
            label={t.bus.name}
            value={p.name}
            onChangeText={(name) => set(i, { name })}
            maxLength={80}
            testID={`bus-passenger-${i}-name`}
          />
          <Field
            label={t.bus.phone}
            value={p.phone}
            onChangeText={(phone) => set(i, { phone })}
            keyboardType="phone-pad"
            testID={`bus-passenger-${i}-phone`}
          />
        </Card>
      ))}
      {passengers.length < max ? (
        <Button
          label={t.bus.add}
          variant="ghost"
          onPress={() => setPassengers((list) => [...list, { name: '', phone: '' }])}
          testID="bus-add-passenger"
        />
      ) : null}
      <Note icon={Lock}>
        {tr.mode === 'train'
          ? t.train.smsNote
          : tr.mode === 'carpool'
            ? t.carpool.smsNote
            : t.bus.smsNote}
      </Note>
      <Text style={styles.muted}>
        {tr.mode === 'train'
          ? t.train.rules
          : tr.mode === 'carpool'
            ? t.carpool.rules
            : t.bus.rules}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  route: { color: colors.text, fontWeight: '800', fontSize: font.headline },
  time: { color: colors.brand, fontWeight: '800', fontSize: font.title },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small, flexShrink: 1 },
  link: { color: colors.brand, fontWeight: '700', fontSize: font.small },
});
