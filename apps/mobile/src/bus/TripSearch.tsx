import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ArrowLeftRight, BadgeCheck, Bus, Car, TrainFront } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../api';
import { formatTime as busTime, formatXaf } from '../format';
import { t } from '../i18n/fr';
import { colors, font, space } from '../theme';
import { Chip } from '../ui/Form';
import { Badge, Card, Eyebrow, IconButton } from '../ui/kit';
import { Empty, Failure, Loading, Screen } from '../ui/Layout';
import { Text } from '../ui/Text';

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'Africa/Brazzaville',
});
/** Gares de la ligne Pointe-Noire – Brazzaville (ordre de la ligne). */
const STATIONS = ['Pointe-Noire', 'Dolisie', 'Nkayi', 'Madingou', 'Brazzaville'];
/** Jour de Brazzaville (UTC+1), « AAAA-MM-JJ ». */
const congoDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

/**
 * Recherche d'un départ : car d'une compagnie (« bus ») ou voiture d'un conducteur vérifié
 * (« carpool »). Même réservation ensuite : places payées d'avance, un code par passager.
 */
export function TripSearch({ mode }: { mode: 'bus' | 'carpool' | 'train' }) {
  const carpool = mode === 'carpool';
  const train = mode === 'train';
  const intro = train ? t.train.intro : carpool ? t.carpool.intro : t.bus.intro;
  const noTrips = train ? t.train.noTrips : carpool ? t.carpool.noTrips : t.bus.noTrips;
  const Icon = train ? TrainFront : carpool ? Car : Bus;
  const router = useRouter();
  const [from, setFrom] = useState('Pointe-Noire');
  const [to, setTo] = useState('Brazzaville');
  const days = useMemo(() => {
    const now = Date.now();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now + i * 86_400_000);
      return { offset: i, date: congoDay(d), label: dayLabel.format(d) };
    });
  }, []);
  const [date, setDate] = useState(days[0]!.date);
  const cities = useQuery({
    queryKey: ['bus', 'cities'],
    queryFn: async () => unwrap(await api.GET('/v1/bus/cities')).items,
    staleTime: 3_600_000,
  });
  const trips = useQuery({
    queryKey: ['bus', 'trips', mode, from, to, date],
    queryFn: async () =>
      unwrap(await api.GET('/v1/bus/trips', { params: { query: { from, to, date, mode } } })).items,
    enabled: from !== to,
  });

  if (cities.isPending) return <Loading />;
  if (cities.isError)
    return <Failure message={errorMessage(cities.error)} onRetry={() => void cities.refetch()} />;
  const cityRow = (value: string, onChange: (c: string) => void, prefix: string) => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {(train ? STATIONS : cities.data).map((c) => (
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
    <Screen refreshing={trips.isRefetching} onRefresh={() => void trips.refetch()}>
      <Text style={styles.muted}>{intro}</Text>
      <Card>
        <View style={styles.between}>
          <Eyebrow>{t.bus.from}</Eyebrow>
          <IconButton
            icon={ArrowLeftRight}
            label={t.bus.swap}
            onPress={() => {
              setFrom(to);
              setTo(from);
            }}
            testID="bus-swap"
          />
        </View>
        {cityRow(from, setFrom, 'bus-from')}
        <Eyebrow>{t.bus.to}</Eyebrow>
        {cityRow(to, setTo, 'bus-to')}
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
              testID={`bus-day-${d.offset}`}
            />
          ))}
        </ScrollView>
      </Card>

      {trips.isPending && from !== to ? <Loading /> : null}
      {trips.isError ? (
        <Failure message={errorMessage(trips.error)} onRetry={() => void trips.refetch()} />
      ) : null}
      {trips.data?.length === 0 ? <Empty message={noTrips} /> : null}
      {trips.data?.map((trip) => (
        <Pressable
          key={trip.id}
          onPress={() => router.push(`/bus/${trip.id}`)}
          disabled={trip.seatsLeft === 0}
          accessibilityRole="button"
          testID={`bus-trip-${trip.id}`}
        >
          <Card>
            <View style={styles.between}>
              <View style={styles.times}>
                <Text style={styles.time}>{busTime(trip.departsAt)}</Text>
                <Text style={styles.muted}>→ {busTime(trip.arrivesAt)}</Text>
              </View>
              <Text style={styles.price}>{formatXaf(trip.fare)}</Text>
            </View>
            <View style={styles.between}>
              <View style={styles.company}>
                <Icon color={colors.muted} size={16} />
                <Text style={styles.body} numberOfLines={1}>
                  {trip.company.name} · {t.bus.duration(trip.durationMinutes)}
                </Text>
                {carpool && trip.company.verified ? (
                  <BadgeCheck
                    color={colors.brand}
                    size={16}
                    accessibilityLabel={t.carpool.verified}
                  />
                ) : null}
              </View>
              <Badge
                label={t.bus.seatsLeft(trip.seatsLeft)}
                tone={
                  trip.seatsLeft === 0
                    ? 'danger'
                    : trip.seatsLeft < (carpool ? 2 : 6)
                      ? 'waiting'
                      : 'neutral'
                }
              />
            </View>
            {trip.travelClass ? (
              <View style={styles.company}>
                <Badge
                  label={t.train.classes[trip.travelClass]!}
                  tone={trip.travelClass === 'first' ? 'brand' : 'neutral'}
                />
                <Text style={styles.muted} numberOfLines={1}>
                  {t.train.classHint[trip.travelClass]}
                </Text>
              </View>
            ) : null}
            <Text style={styles.muted} numberOfLines={1}>
              {trip.departurePoint}
              {trip.busLabel ? ` · ${trip.busLabel}` : ''}
            </Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, paddingVertical: 2 },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  times: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  time: { color: colors.text, fontWeight: '800', fontSize: font.headline },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.title },
  company: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  body: { color: colors.text, fontSize: font.body, flexShrink: 1 },
  muted: { color: colors.muted, fontSize: font.small },
});
