import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { CalendarDays, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, radius, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

const CATEGORIES = ['concert', 'sport', 'spectacle', 'festival', 'conference', 'autre'] as const;

/** Agenda de la ville : affiche, date, lieu, prix de départ, complet ou non. */
export default function EventsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number] | null>(null);
  const list = useQuery({
    queryKey: ['events', city, category],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/events', {
          params: { query: { city, ...(category ? { category } : {}) } },
        }),
      ).items,
  });
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.events.intro}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          <Chip
            label={t.events.all}
            selected={category === null}
            onPress={() => setCategory(null)}
            testID="events-category-all"
          />
          {CATEGORIES.map((c) => (
            <Chip
              key={c}
              label={t.events.categories[c]!}
              selected={category === c}
              onPress={() => setCategory(c)}
              testID={`events-category-${c}`}
            />
          ))}
        </View>
      </ScrollView>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.events.none} />
      ) : (
        list.data.map((e) => (
          <Pressable
            key={e.id}
            onPress={() => router.push(`/evenements/${e.id}`)}
            accessibilityRole="button"
            testID={`event-${e.id}`}
          >
            <Card>
              <View style={styles.row}>
                <ProductImage uri={e.poster ?? null} title={e.title} style={styles.poster} />
                <View style={styles.flex}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {e.title}
                  </Text>
                  <View style={styles.line}>
                    <CalendarDays color={colors.muted} size={14} />
                    <Text style={styles.muted}>{formatDateTime(e.startsAt)}</Text>
                  </View>
                  <View style={styles.line}>
                    <MapPin color={colors.muted} size={14} />
                    <Text style={styles.muted} numberOfLines={1}>
                      {e.venue}
                    </Text>
                  </View>
                  <View style={styles.line}>
                    {e.soldOut ? (
                      <Badge label={t.events.soldOut} tone="neutral" />
                    ) : (
                      <Text style={styles.price}>{t.events.from(formatXaf(e.priceFrom))}</Text>
                    )}
                    <Text style={styles.muted}>· {t.events.categories[e.category]}</Text>
                  </View>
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
  poster: { width: 84, height: 84, borderRadius: radius.md },
  flex: { flex: 1, gap: 4 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
