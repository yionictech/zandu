import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { MapPin, Star } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { addDays, dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';

/** Hôtels et maisons d'hôtes de la ville, libres aux dates choisies. */
export default function HotelsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => dayFromToday(i)), []);
  const [checkIn, setCheckIn] = useState(days[0]!);
  const [nights, setNights] = useState(1);
  const [guests, setGuests] = useState(2);
  const checkOut = addDays(checkIn, nights);
  const list = useQuery({
    queryKey: ['hotels', city, checkIn, checkOut, guests],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/hotels', { params: { query: { city, checkIn, checkOut, guests } } }),
      ).items,
  });
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.stays.intro}</Text>
      <Eyebrow>{t.stays.arrival}</Eyebrow>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          {days.map((d, i) => (
            <Chip
              key={d}
              label={formatDay(d)}
              selected={checkIn === d}
              onPress={() => setCheckIn(d)}
              testID={`stay-day-${i}`}
            />
          ))}
        </View>
      </ScrollView>
      <Card>
        <View testID="stay-nights">
          <Stepper
            label={t.stays.nights}
            hint={t.stays.range(formatDay(checkIn), formatDay(checkOut))}
            value={nights}
            onChange={setNights}
            min={1}
            max={30}
          />
        </View>
        <View testID="stay-guests">
          <Stepper label={t.stays.guests} value={guests} onChange={setGuests} min={1} max={10} />
        </View>
      </Card>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.stays.none} />
      ) : (
        list.data.map((h) => (
          <Pressable
            key={h.id}
            onPress={() =>
              router.push({
                pathname: '/hotels/[id]',
                params: { id: h.id, checkIn, checkOut, guests: String(guests) },
              })
            }
            accessibilityRole="button"
            testID={`hotel-${h.slug}`}
          >
            <Card>
              <View style={styles.row}>
                <ProductImage uri={h.photo ?? null} title={h.name} style={styles.photo} />
                <View style={styles.flex}>
                  <Badge label={t.stays.kind[h.kind]!} tone="neutral" />
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {h.name}
                  </Text>
                  <View style={styles.line}>
                    <MapPin color={colors.muted} size={14} />
                    <Text style={styles.muted} numberOfLines={1}>
                      {h.zone}
                    </Text>
                    {h.ratingAvg ? (
                      <>
                        <Star color={colors.muted} size={14} />
                        <Text style={styles.muted}>{h.ratingAvg.toFixed(1)}</Text>
                      </>
                    ) : null}
                  </View>
                  {h.available ? (
                    <Text style={styles.price}>{t.stays.from(formatXaf(h.priceFrom))}</Text>
                  ) : (
                    <Text style={styles.muted}>{t.stays.full}</Text>
                  )}
                </View>
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space.sm },
  row: { flexDirection: 'row', gap: space.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  photo: { width: 92, height: 92, borderRadius: radius.md },
  flex: { flex: 1, gap: 4, alignItems: 'flex-start' },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
