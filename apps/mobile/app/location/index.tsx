import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { MapPin, Users } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { Toggle } from '../../src/seller/ui';
import { addDays, dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';

const CATEGORIES = ['citadine', 'berline', 'suv', 'pickup', 'minibus'] as const;

/** Location de voitures : véhicules libres aux dates choisies, avec ou sans chauffeur. */
export default function RentalsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => dayFromToday(i)), []);
  const [start, setStart] = useState(days[0]!);
  const [count, setCount] = useState(1);
  const [driver, setDriver] = useState(false);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number] | null>(null);
  const end = addDays(start, count);
  const list = useQuery({
    queryKey: ['rentals', city, start, end, driver, category],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/rentals/vehicles', {
          params: {
            query: {
              city,
              start,
              end,
              driver: driver ? 'true' : 'false',
              ...(category ? { category } : {}),
            },
          },
        }),
      ).items,
  });
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.rentals.intro}</Text>
      <Eyebrow>{t.rentals.start}</Eyebrow>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          {days.map((d, i) => (
            <Chip
              key={d}
              label={formatDay(d)}
              selected={start === d}
              onPress={() => setStart(d)}
              testID={`rental-day-${i}`}
            />
          ))}
        </View>
      </ScrollView>
      <Card>
        <View testID="rental-days">
          <Stepper
            label={t.rentals.days}
            hint={t.rentals.range(formatDay(start), formatDay(end))}
            value={count}
            onChange={setCount}
            min={1}
            max={30}
          />
        </View>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t.rentals.driverToggle}</Text>
            <Text style={styles.muted}>{t.rentals.driverToggleHint}</Text>
          </View>
          <Toggle
            value={driver}
            onChange={setDriver}
            label={t.rentals.driverToggle}
            testID="rental-driver"
          />
        </View>
      </Card>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          <Chip label={t.rentals.all} selected={!category} onPress={() => setCategory(null)} />
          {CATEGORIES.map((c) => (
            <Chip
              key={c}
              label={t.rentals.category[c]!}
              selected={category === c}
              onPress={() => setCategory(c)}
              testID={`rental-category-${c}`}
            />
          ))}
        </View>
      </ScrollView>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.rentals.none} />
      ) : (
        list.data.map((v) => (
          <Pressable
            key={v.id}
            onPress={() =>
              router.push({
                pathname: '/location/[id]',
                params: { id: v.id, start, end, driver: driver ? '1' : '0' },
              })
            }
            accessibilityRole="button"
            testID={`vehicle-${v.name}`}
          >
            <Card>
              <View style={styles.row}>
                <ProductImage uri={v.photo ?? null} title={v.name} style={styles.photo} />
                <View style={styles.flex}>
                  <Badge label={t.rentals.category[v.category]!} tone="neutral" />
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {v.name}
                  </Text>
                  <View style={styles.line}>
                    <Users color={colors.muted} size={14} />
                    <Text style={styles.muted}>
                      {t.rentals.seats(v.seats)} ·{' '}
                      {v.automatic ? t.rentals.automatic : t.rentals.manual}
                    </Text>
                  </View>
                  <View style={styles.line}>
                    <MapPin color={colors.muted} size={14} />
                    <Text style={styles.muted} numberOfLines={1}>
                      {v.agency} · {v.zone}
                    </Text>
                  </View>
                  {v.available ? (
                    <Text style={styles.price}>{t.rentals.perDay(formatXaf(v.price))}</Text>
                  ) : (
                    <Text style={styles.muted}>{t.rentals.busy}</Text>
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
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  photo: { width: 92, height: 92, borderRadius: radius.md },
  flex: { flex: 1, gap: 4, alignItems: 'flex-start' },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
