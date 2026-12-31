import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatDateTime, formatXaf } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { colors, font, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../../src/ui/Layout';
import { RequireRole } from '../../../src/ui/RequireRole';
import { useShop } from '../../../src/seller/queries';
import { Text } from '../../../src/ui/Text';

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'Africa/Brazzaville',
});
const congoDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

/** Compagnie de bus : ses départs (vendus, embarqués) et la publication d'un départ. */
export default function CompanyTripsScreen() {
  return (
    <RequireRole role="seller">
      <Trips />
    </RequireRole>
  );
}

function Trips() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const shopType = useShop().data?.shopType;
  const carpool = shopType === 'carpool';
  const train = shopType === 'train';
  const trips = useQuery({
    queryKey: ['bus', 'company-trips'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/bus/trips')).items,
    refetchInterval: 30_000,
  });
  if (trips.isPending) return <Loading />;
  if (trips.isError)
    return <Failure message={errorMessage(trips.error)} onRetry={() => void trips.refetch()} />;
  const upcoming = trips.data.filter((x) => x.status === 'scheduled');
  const past = trips.data.filter((x) => x.status !== 'scheduled');
  const row = (x: (typeof trips.data)[number]) => (
    <Pressable
      key={x.id}
      onPress={() => router.push(`/vendeur/bus/${x.id}`)}
      accessibilityRole="button"
      testID="company-trip"
    >
      <Card>
        <View style={styles.between}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>
              {x.fromCity} → {x.toCity}
              {x.travelClass ? ` · ${t.train.classes[x.travelClass]}` : ''}
            </Text>
            <Text style={styles.muted}>
              {formatDateTime(x.departsAt)} · {formatXaf(x.fare)}
            </Text>
            <Text style={styles.muted}>
              {t.bus.sold(x.sold, x.seats)} · {t.bus.boardedCount(x.boarded)}
            </Text>
          </View>
          <Badge
            label={t.bus.status[x.status]}
            tone={
              x.status === 'scheduled' ? 'brand' : x.status === 'cancelled' ? 'danger' : 'neutral'
            }
          />
          <ChevronRight color={colors.muted} size={18} />
        </View>
      </Card>
    </Pressable>
  );
  return (
    <Screen refreshing={trips.isRefetching} onRefresh={() => void trips.refetch()}>
      {creating ? (
        <NewTrip carpool={carpool} train={train} onDone={() => setCreating(false)} />
      ) : (
        <Button
          label={train ? t.train.newTrip : carpool ? t.carpool.newTrip : t.bus.newTrip}
          onPress={() => setCreating(true)}
          testID="company-new-trip"
        />
      )}
      <Eyebrow>{t.bus.myTrips}</Eyebrow>
      {upcoming.length === 0 ? <Empty message={t.bus.noMyTrips} /> : null}
      {upcoming.map(row)}
      {past.length ? <Eyebrow>{t.bus.status.departed}</Eyebrow> : null}
      {past.map(row)}
    </Screen>
  );
}

const STATIONS = ['Pointe-Noire', 'Dolisie', 'Nkayi', 'Madingou', 'Brazzaville'];

function NewTrip({
  carpool,
  train,
  onDone,
}: {
  carpool: boolean;
  train: boolean;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const cities = useQuery({
    queryKey: ['bus', 'cities'],
    queryFn: async () => unwrap(await api.GET('/v1/bus/cities')).items,
  });
  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(Date.now() + i * 86_400_000);
        return { offset: i, date: congoDay(d), label: dayLabel.format(d) };
      }),
    [],
  );
  const [from, setFrom] = useState('Pointe-Noire');
  const [to, setTo] = useState('Brazzaville');
  const [date, setDate] = useState(days[1]!.date);
  const [time, setTime] = useState('06:00');
  // Voiture : 3 places, 5 000 FCFA, 3 h par défaut ; car : 70 places, 12 000, 10 h.
  // Train : 2e classe, 400 places (5 voitures de 80), 15 000 FCFA, 13 h.
  const [hours, setHours] = useState(carpool ? '3' : train ? '13' : '10');
  const [fare, setFare] = useState(carpool ? '5000' : train ? '15000' : '12000');
  const [seats, setSeats] = useState(carpool ? '3' : train ? '400' : '70');
  const [travelClass, setTravelClass] = useState<'first' | 'second'>('second');
  const [busLabel, setBusLabel] = useState('');
  const [point, setPoint] = useState('');
  const create = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/bus/trips', {
          body: {
            fromCity: from,
            toCity: to,
            departsAt: new Date(`${date}T${time}:00+01:00`).toISOString(),
            durationMinutes: Math.round(Number(hours.replace(',', '.')) * 60),
            fare: Number(fare.replace(/\D/g, '')),
            seats: Number(seats.replace(/\D/g, '')),
            ...(busLabel.trim() ? { busLabel: busLabel.trim() } : {}),
            departurePoint: point.trim(),
            ...(train ? { travelClass } : {}),
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['bus'] });
      onDone();
    },
  });
  const valid =
    from !== to &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(time) &&
    point.trim().length >= 3 &&
    Number(hours) > 0;
  const cityRow = (value: string, onChange: (c: string) => void, prefix: string) => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {(train ? STATIONS : (cities.data ?? [])).map((c) => (
        <Chip
          key={c}
          label={c}
          selected={value === c}
          onPress={() => onChange(c)}
          testID={`${prefix}-${c}`}
        />
      ))}
    </ScrollView>
  );
  return (
    <Card>
      <Text style={styles.cardTitle}>
        {train ? t.train.newTrip : carpool ? t.carpool.newTrip : t.bus.newTrip}
      </Text>
      {train ? (
        <>
          <Eyebrow>{t.train.travelClass}</Eyebrow>
          <View style={styles.row}>
            {(['first', 'second'] as const).map((c) => (
              <Chip
                key={c}
                label={t.train.classes[c]!}
                selected={travelClass === c}
                onPress={() => {
                  setTravelClass(c);
                  setSeats(c === 'first' ? '80' : '400');
                  setFare(c === 'first' ? '25000' : '15000');
                }}
                testID={`trip-class-${c}`}
              />
            ))}
          </View>
        </>
      ) : null}
      <Eyebrow>{t.bus.from}</Eyebrow>
      {cityRow(from, setFrom, 'trip-from')}
      <Eyebrow>{t.bus.to}</Eyebrow>
      {cityRow(to, setTo, 'trip-to')}
      <Eyebrow>{t.bus.day}</Eyebrow>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {days.map((d) => (
          <Chip
            key={d.date}
            label={t.bus.days(d.offset, d.label)}
            selected={date === d.date}
            onPress={() => setDate(d.date)}
            testID={`trip-day-${d.offset}`}
          />
        ))}
      </ScrollView>
      <View style={styles.twoCols}>
        <View style={styles.flex}>
          <Field label={t.bus.time} value={time} onChangeText={setTime} testID="trip-time" />
        </View>
        <View style={styles.flex}>
          <Field
            label={t.bus.durationHours}
            value={hours}
            onChangeText={setHours}
            keyboardType="decimal-pad"
            testID="trip-hours"
          />
        </View>
      </View>
      <View style={styles.twoCols}>
        <View style={styles.flex}>
          <Field
            label={t.bus.fare}
            value={fare}
            onChangeText={setFare}
            keyboardType="number-pad"
            testID="trip-fare"
          />
        </View>
        <View style={styles.flex}>
          <Field
            label={t.bus.seats}
            value={seats}
            onChangeText={setSeats}
            keyboardType="number-pad"
            testID="trip-seats"
          />
        </View>
      </View>
      <Field
        label={t.bus.departurePoint}
        value={point}
        onChangeText={setPoint}
        placeholder={
          train
            ? t.train.pointPlaceholder
            : carpool
              ? t.carpool.pointPlaceholder
              : t.bus.pointPlaceholder
        }
        testID="trip-point"
      />
      <Field
        label={train ? t.train.trainLabel : carpool ? t.carpool.carLabel : t.bus.busLabel}
        value={busLabel}
        onChangeText={setBusLabel}
        placeholder={
          train
            ? t.train.trainPlaceholder
            : carpool
              ? t.carpool.carPlaceholder
              : t.bus.busPlaceholder
        }
        maxLength={60}
      />
      <ErrorText message={create.error ? errorMessage(create.error) : null} />
      <Button
        label={train ? t.train.publish : carpool ? t.carpool.publish : t.bus.publish}
        onPress={() => create.mutate()}
        disabled={!valid}
        loading={create.isPending}
        testID="trip-publish"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, paddingVertical: 2 },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  twoCols: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
