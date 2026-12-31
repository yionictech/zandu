import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { BadgeCheck, ChevronRight, Truck } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Card, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

/** Grossistes de la ville : réassort des boutiques au carton. */
export default function WholesalersScreen() {
  const router = useRouter();
  const list = useQuery({
    queryKey: ['wholesalers'],
    queryFn: async () => unwrap(await api.GET('/v1/wholesalers')).items,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.wholesale.intro}</Text>
      <Note icon={Truck}>{t.wholesale.rules}</Note>
      {list.data.length === 0 ? <Empty message={t.wholesale.empty} /> : null}
      {list.data.map((w) => (
        <Pressable
          key={w.id}
          onPress={() => router.push(`/grossistes/${w.id}`)}
          accessibilityRole="button"
          testID={`wholesaler-${w.id}`}
        >
          <Card>
            <View style={styles.row}>
              <ProductImage uri={w.coverImage} title={w.shopName} style={styles.image} />
              <View style={styles.flex}>
                <View style={styles.inline}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {w.shopName}
                  </Text>
                  {w.verified ? <BadgeCheck color={colors.trust} size={16} /> : null}
                </View>
                <Text style={styles.muted}>
                  {w.zone} · {w.city}
                  {w.openingHours ? ` · ${w.openingHours}` : ''}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {w.categories.join(', ')}
                </Text>
                <Text style={styles.meta}>
                  {t.wholesale.products(w.productCount)}
                  {w.minPrice ? ` · ${t.wholesale.from(formatXaf(w.minPrice))}` : ''}
                </Text>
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
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  flex: { flex: 1, gap: 2 },
  image: { width: 56, height: 56, borderRadius: 12 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body, flexShrink: 1 },
  muted: { color: colors.muted, fontSize: font.small },
  meta: { color: colors.text, fontSize: font.small, fontWeight: '700' },
});
