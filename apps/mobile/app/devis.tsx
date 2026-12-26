import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { CalendarClock, Check } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../src/api';
import { formatDateTime, formatXaf } from '../src/format';
import { t } from '../src/i18n/fr';
import { useSession } from '../src/session';
import { colors, font, space } from '../src/theme';
import { Button } from '../src/ui/Button';
import { ErrorText } from '../src/ui/Form';
import { Badge, Card, Note } from '../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../src/ui/Layout';
import { Text } from '../src/ui/Text';

/** Mes demandes de devis : en attente, devis reçu (accepter et payer), rendez-vous. */
export default function MyBookingsScreen() {
  const { sent } = useLocalSearchParams<{ sent?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const list = useQuery({
    queryKey: ['bookings'],
    queryFn: async () => unwrap(await api.GET('/v1/bookings')).items,
    enabled: !!user,
    refetchInterval: 15_000,
  });
  const accept = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/bookings/{id}/accept', { params: { path: { id } } })),
    onSuccess: (r) => router.push(`/paiement/${r.checkoutId}`),
  });
  const cancel = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/bookings/{id}/cancel', { params: { path: { id } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  });

  if (!ready) return <Loading />;
  if (!user) return <Redirect href={{ pathname: '/connexion', params: { next: '/devis' } }} />;
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const error = accept.error ?? cancel.error;

  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      {sent ? <Note icon={Check}>{t.booking.sent}</Note> : null}
      <ErrorText message={error ? errorMessage(error) : null} />
      {list.data.length === 0 ? <Empty message={t.booking.noRequests} /> : null}
      {list.data.map((b) => (
        <Card key={b.id} testID={`booking-${b.status}`} highlight={b.status === 'quoted'}>
          <View style={styles.row}>
            <Text style={[styles.title, styles.flex]}>{b.product.title}</Text>
            <Badge
              label={t.booking.status[b.status]}
              tone={b.status === 'quoted' || b.status === 'accepted' ? 'brand' : 'neutral'}
            />
          </View>
          <Text style={styles.muted}>
            {b.artisan.shopName} · {b.zone}
          </Text>
          <Text style={styles.body}>{b.description}</Text>
          {b.status === 'quoted' || b.status === 'accepted' ? (
            <View style={styles.row}>
              <CalendarClock color={colors.brand} size={18} />
              <Text style={styles.quote} testID="booking-quote">
                {t.booking.quote(formatXaf(b.quoteAmount ?? 0), formatDateTime(b.slotAt!))}
              </Text>
            </View>
          ) : (
            <Text style={styles.muted}>{t.booking.wanted(formatDateTime(b.wantedAt))}</Text>
          )}
          {b.quoteNote ? <Text style={styles.muted}>« {b.quoteNote} »</Text> : null}
          {b.declineReason ? <Text style={styles.muted}>« {b.declineReason} »</Text> : null}
          {b.status === 'quoted' ? (
            <Button
              label={t.booking.accept(formatXaf(b.quoteAmount ?? 0))}
              onPress={() => accept.mutate(b.id)}
              loading={accept.isPending && accept.variables === b.id}
              testID="booking-accept"
            />
          ) : null}
          {b.status === 'accepted' && b.orderId ? (
            <Button
              label={t.booking.openOrder}
              variant="secondary"
              onPress={() => router.push(`/commande/${b.orderId}`)}
              testID="booking-open-order"
            />
          ) : null}
          {b.status === 'requested' || b.status === 'quoted' ? (
            <Button
              label={t.booking.cancel}
              variant="ghost"
              onPress={() => cancel.mutate(b.id)}
              loading={cancel.isPending && cancel.variables === b.id}
            />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text },
  quote: { color: colors.text, fontWeight: '800' },
  muted: { color: colors.muted, fontSize: font.small },
});
