import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Check, ShieldCheck } from 'lucide-react-native';
import { Image, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText } from '../../src/ui/Form';
import { Badge, Card, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Mes ordonnances : en attente, devis reçu (accepter et payer), commande en cours. */
export default function MyPrescriptionsScreen() {
  const { sent } = useLocalSearchParams<{ sent?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const list = useQuery({
    queryKey: ['prescriptions'],
    queryFn: async () => unwrap(await api.GET('/v1/prescriptions')).items,
    enabled: !!user,
    refetchInterval: 15_000,
  });
  const accept = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/prescriptions/{id}/accept', { params: { path: { id } } })),
    onSuccess: (r) => router.push(`/paiement/${r.checkoutId}`),
  });
  const cancel = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/prescriptions/{id}/cancel', { params: { path: { id } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['prescriptions'] }),
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/ordonnances' } }} />;
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const error = accept.error ?? cancel.error;

  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      footer={
        <Button
          label={t.prescription.new}
          onPress={() => router.push('/ordonnances/nouvelle')}
          testID="prescription-new"
        />
      }
    >
      {sent ? <Note icon={Check}>{t.prescription.sent}</Note> : null}
      {list.data.length === 0 ? (
        <>
          <Text style={styles.body}>{t.prescription.intro}</Text>
          <Note icon={ShieldCheck}>{t.prescription.rules}</Note>
          <Empty message={t.prescription.empty} />
        </>
      ) : null}
      <ErrorText message={error ? errorMessage(error) : null} />
      {list.data.map((r) => (
        <Card key={r.id} testID={`prescription-${r.status}`} highlight={r.status === 'quoted'}>
          <View style={styles.row}>
            <Text style={[styles.title, styles.flex]}>{r.pharmacy.shopName}</Text>
            <Badge
              label={t.prescription.status[r.status]}
              tone={
                r.status === 'quoted' || r.status === 'accepted'
                  ? 'brand'
                  : r.status === 'declined'
                    ? 'danger'
                    : 'neutral'
              }
            />
          </View>
          <Text style={styles.muted}>
            {formatDateTime(r.createdAt)} · {t.prescription.delivery} {r.delivery.zone}
          </Text>
          <View style={styles.photos}>
            {r.photos.map((url) => (
              <Image key={url} source={{ uri: url }} style={styles.thumb} />
            ))}
          </View>
          {r.note ? <Text style={styles.muted}>« {r.note} »</Text> : null}
          {r.quote ? (
            <View style={styles.quote} testID="prescription-quote">
              {r.quote.lines.map((l, i) => (
                <View key={i} style={styles.between}>
                  <Text style={[styles.body, styles.flex]}>
                    {l.quantity} × {l.name}
                    {l.substitute ? ` (${t.prescription.substitute})` : ''}
                  </Text>
                  <Text style={styles.body}>{formatXaf(l.quantity * l.unitPrice)}</Text>
                </View>
              ))}
              <View style={styles.between}>
                <Text style={styles.muted}>{t.prescription.delivery}</Text>
                <Text style={styles.muted}>{formatXaf(r.quote.deliveryFee)}</Text>
              </View>
              <View style={styles.between}>
                <Text style={styles.title}>{t.prescription.total}</Text>
                <Text style={styles.title}>{formatXaf(r.quote.total)}</Text>
              </View>
              {r.quote.note ? <Text style={styles.muted}>« {r.quote.note} »</Text> : null}
              {r.status === 'quoted' ? (
                <Text style={styles.muted}>
                  {t.prescription.validUntil(formatDateTime(r.quote.validUntil))}
                </Text>
              ) : null}
            </View>
          ) : null}
          {r.declineReason ? (
            <Text style={styles.muted}>{t.prescription.declined(r.declineReason)}</Text>
          ) : null}
          {r.status === 'quoted' && r.quote ? (
            <Button
              label={t.prescription.accept(formatXaf(r.quote.total))}
              onPress={() => accept.mutate(r.id)}
              loading={accept.isPending && accept.variables === r.id}
              testID="prescription-accept"
            />
          ) : null}
          {r.status === 'accepted' && r.orderId ? (
            <Button
              label={t.prescription.openOrder}
              variant="secondary"
              onPress={() => router.push(`/commande/${r.orderId}`)}
              testID="prescription-open-order"
            />
          ) : null}
          {r.status === 'requested' || r.status === 'quoted' ? (
            <Button
              label={t.prescription.cancel}
              variant="ghost"
              onPress={() => cancel.mutate(r.id)}
              loading={cancel.isPending && cancel.variables === r.id}
            />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  flex: { flex: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text },
  muted: { color: colors.muted, fontSize: font.small },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  thumb: { width: 56, height: 56, borderRadius: radius.md },
  quote: {
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
});
