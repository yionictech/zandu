import { useMutation, useQuery } from '@tanstack/react-query';
import { appointmentCancellable } from '@zandu/domain';
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Mes rendez-vous médecin : à venir et passés ; annulation jusqu'à 2 h avant. */
export default function MyAppointmentsScreen() {
  const router = useRouter();
  const { ready, user } = useSession();
  const list = useQuery({
    queryKey: ['health', 'mine'],
    enabled: !!user,
    queryFn: async () => unwrap(await api.GET('/v1/health/appointments')).items,
  });
  const cancel = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/health/appointments/{id}/cancel', { params: { path: { id } } })),
    onSuccess: () => void list.refetch(),
  });
  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/sante/rendez-vous' } }} />;
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const now = new Date();
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      {list.data.length === 0 ? <Empty message={t.health.noneMine} /> : null}
      <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
      {list.data.map((a) => {
        const upcoming = a.status === 'booked' && new Date(a.startsAt) > now;
        return (
          <Card key={a.id} highlight={upcoming} testID="health-appointment">
            <View style={styles.row}>
              <Badge
                label={t.health.status[a.status]!}
                tone={a.status === 'booked' ? 'brand' : 'neutral'}
              />
              <Text style={styles.muted}>
                {a.pay === 'online'
                  ? t.health.paidOnline
                  : t.health.payOnsiteAmount(formatXaf(a.price))}
              </Text>
            </View>
            <Text style={styles.cardTitle}>{formatDateTime(a.startsAt)}</Text>
            <Text style={styles.body}>
              {a.practitioner} · {a.service}
            </Text>
            <Text style={styles.muted}>
              {a.clinic} · {a.address}
            </Text>
            <Text style={styles.muted}>{a.patient}</Text>
            {a.orderId ? (
              <Button
                label={t.health.orderLink}
                variant="ghost"
                onPress={() => router.push(`/commande/${a.orderId}`)}
              />
            ) : null}
            {upcoming && appointmentCancellable(new Date(a.startsAt), now) ? (
              <>
                <Text style={styles.muted}>{t.health.cancelHint}</Text>
                <Button
                  label={t.health.cancel}
                  variant="secondary"
                  onPress={() => cancel.mutate(a.id)}
                  loading={cancel.isPending && cancel.variables === a.id}
                  testID="health-cancel"
                />
              </>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
