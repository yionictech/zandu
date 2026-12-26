import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { BellRing, Repeat } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, newIdempotencyKey, unwrap } from '../../src/api';
import { formatDate } from '../../src/format';
import { GAS, WATER } from '../../src/refill';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText } from '../../src/ui/Form';
import { Card, Eyebrow, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductTile } from '../../src/ui/ProductTile';
import { Text } from '../../src/ui/Text';

/** Gaz et eau : bouteilles et bidons des dépôts, abonnements (rappel, recommander en un geste). */
export default function RefillScreen() {
  const { due } = useLocalSearchParams<{ due?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const [tab, setTab] = useState<'gas' | 'water'>('gas');
  const products = useQuery({
    queryKey: ['products', 'refill', tab],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/products', {
          params: { query: { categoryId: tab === 'gas' ? GAS : WATER, limit: 50 } },
        }),
      ).items,
  });
  const subs = useQuery({
    queryKey: ['refills'],
    queryFn: async () => unwrap(await api.GET('/v1/refills/subscriptions')).items,
    enabled: !!user,
  });
  const order = useMutation({
    mutationFn: async (id: string) =>
      unwrap(
        await api.POST('/v1/refills/subscriptions/{id}/order', {
          params: { path: { id }, header: { 'Idempotency-Key': newIdempotencyKey() } },
        }),
      ),
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: ['refills'] });
      router.push(`/paiement/${c.id}`);
    },
  });
  const stop = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.DELETE('/v1/refills/subscriptions/{id}', { params: { path: { id } } })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['refills'] }),
  });

  if (products.isPending) return <Loading />;
  if (products.isError)
    return (
      <Failure message={errorMessage(products.error)} onRetry={() => void products.refetch()} />
    );
  return (
    <Screen refreshing={products.isRefetching} onRefresh={() => void products.refetch()}>
      <Text style={styles.muted}>{t.refill.intro}</Text>

      {user ? (
        <>
          <View style={styles.row}>
            <Eyebrow>{t.refill.mine}</Eyebrow>
            <Link href="/gaz/abonnement" asChild>
              <Pressable accessibilityRole="link" testID="refill-subscribe">
                <Text style={styles.link}>{t.refill.subscribe}</Text>
              </Pressable>
            </Link>
          </View>
          {subs.data?.length === 0 ? <Text style={styles.muted}>{t.refill.none}</Text> : null}
          {subs.data?.map((s) => (
            <Card key={s.id} highlight={s.due || s.id === due} testID="refill-subscription">
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>
                    {s.quantity} × {s.title}
                    {s.options.length ? ` (${s.options.join(', ')})` : ''}
                  </Text>
                  <Text style={styles.muted}>
                    {s.shopName} · {t.refill.every(s.everyDays)}
                  </Text>
                </View>
                <Repeat color={colors.muted} size={18} />
              </View>
              {s.due ? (
                <Note icon={BellRing} tone="waiting">
                  {t.refill.due}
                </Note>
              ) : (
                <Text style={styles.muted}>{t.refill.next(formatDate(s.nextAt))}</Text>
              )}
              <View style={styles.actions}>
                <View style={styles.flex}>
                  <Button
                    label={t.refill.orderNow}
                    onPress={() => order.mutate(s.id)}
                    loading={order.isPending && order.variables === s.id}
                    testID={`refill-order-${s.id}`}
                  />
                </View>
                <Pressable
                  onPress={() => stop.mutate(s.id)}
                  accessibilityRole="button"
                  hitSlop={8}
                  testID="refill-stop"
                >
                  <Text style={styles.stop}>{t.refill.stop}</Text>
                </Pressable>
              </View>
            </Card>
          ))}
          <ErrorText
            message={
              order.error ? errorMessage(order.error) : stop.error ? errorMessage(stop.error) : null
            }
          />
        </>
      ) : null}

      <View style={styles.tabs}>
        <Chip
          label={t.refill.gas}
          selected={tab === 'gas'}
          onPress={() => setTab('gas')}
          testID="refill-tab-gas"
        />
        <Chip
          label={t.refill.water}
          selected={tab === 'water'}
          onPress={() => setTab('water')}
          testID="refill-tab-water"
        />
      </View>
      {products.data.length === 0 ? <Empty message={t.refill.empty} /> : null}
      <View style={styles.grid}>
        {products.data.map((p) => (
          <View key={p.id} style={styles.cell}>
            <ProductTile product={p} />
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  tabs: { flexDirection: 'row', gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  cell: { width: '50%' },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  link: { color: colors.brand, fontWeight: '700', fontSize: font.small },
  stop: { color: colors.danger, fontWeight: '700', fontSize: font.small },
});
