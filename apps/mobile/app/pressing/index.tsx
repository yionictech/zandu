import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, Clock } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

/** Pressings de la ville : prix de départ, délai, ouvert ou fermé. */
export default function PressingsScreen() {
  const router = useRouter();
  const list = useQuery({
    queryKey: ['pressings'],
    queryFn: async () => unwrap(await api.GET('/v1/pressings')).items,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.laundry.intro}</Text>
      {list.data.length === 0 ? <Empty message={t.laundry.none} /> : null}
      {list.data.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => router.push(`/pressing/${p.id}`)}
          accessibilityRole="button"
          testID={`pressing-${p.id}`}
        >
          <Card>
            <View style={styles.row}>
              <ProductImage uri={p.coverImage ?? null} title={p.shopName} style={styles.image} />
              <View style={styles.flex}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {p.shopName}
                </Text>
                <Text style={styles.muted}>
                  {p.zone} · {t.laundry.from(formatXaf(p.priceFrom))}
                </Text>
                <View style={styles.row}>
                  <Badge
                    label={p.openNow ? t.food.open : t.food.closed}
                    tone={p.openNow ? 'brand' : 'neutral'}
                  />
                  <Clock color={colors.muted} size={14} />
                  <Text style={styles.muted}>{t.laundry.turnaround(p.turnaroundHours)}</Text>
                </View>
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  image: { width: 56, height: 56, borderRadius: 12 },
  flex: { flex: 1, gap: 4 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
