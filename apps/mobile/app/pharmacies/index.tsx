import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, Moon, Siren } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatTime } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Badge, Card, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

/** Pharmacies de garde : de garde maintenant en tête, puis ouvertes, puis fermées. */
export default function PharmaciesScreen() {
  const router = useRouter();
  const list = useQuery({
    queryKey: ['pharmacies'],
    queryFn: async () => unwrap(await api.GET('/v1/pharmacies')).items,
    refetchInterval: 60_000,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.pharmacy.intro}</Text>
      <Note icon={Siren} tone="danger">
        {t.pharmacy.emergency}
      </Note>
      {list.data.length === 0 ? <Empty message={t.pharmacy.empty} /> : null}
      {list.data.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => router.push(`/pharmacies/${p.id}`)}
          accessibilityRole="button"
          testID={`pharmacy-${p.id}`}
        >
          <Card highlight={p.onDuty}>
            <View style={styles.row}>
              <ProductImage uri={p.coverImage ?? null} title={p.shopName} style={styles.image} />
              <View style={styles.flex}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {p.shopName}
                </Text>
                <Text style={styles.muted}>
                  {p.zone} · {p.city}
                </Text>
                <View style={styles.badges}>
                  {p.onDuty ? (
                    <Badge label={t.pharmacy.onDuty} tone="brand" />
                  ) : (
                    <Badge
                      label={p.openNow ? t.pharmacy.open : t.pharmacy.closed}
                      tone={p.openNow ? 'neutral' : 'waiting'}
                    />
                  )}
                  <Text style={styles.muted}>{t.pharmacy.products(p.productCount)}</Text>
                </View>
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
            {p.onDuty && p.dutyEndsAt ? (
              <View style={styles.inline}>
                <Moon color={colors.brand} size={14} />
                <Text style={styles.duty} testID="pharmacy-on-duty">
                  {t.pharmacy.until(formatTime(p.dutyEndsAt))}
                </Text>
              </View>
            ) : p.nextDutyAt ? (
              <Text style={styles.muted}>{t.pharmacy.next(formatDateTime(p.nextDutyAt))}</Text>
            ) : null}
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 },
  image: { width: 56, height: 56, borderRadius: 12 },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  duty: { color: colors.brand, fontWeight: '700', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
