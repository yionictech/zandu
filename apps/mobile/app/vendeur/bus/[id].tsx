import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatDateTime, formatTime } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { colors, font, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../../src/ui/kit';
import { Failure, Loading, Screen } from '../../../src/ui/Layout';
import { RequireRole } from '../../../src/ui/RequireRole';
import { Text } from '../../../src/ui/Text';

/** Un départ côté compagnie : embarquement au code, liste des passagers, annulation. */
export default function CompanyTripScreen() {
  return (
    <RequireRole role="seller">
      <Trip />
    </RequireRole>
  );
}

function Trip() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [boarded, setBoarded] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const data = useQuery({
    queryKey: ['bus', 'passengers', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/seller/bus/trips/{id}/passengers', { params: { path: { id } } })),
    refetchInterval: 15_000,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['bus'] });
  const board = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/bus/trips/{id}/board', {
          params: { path: { id } },
          body: { code: code.trim().toUpperCase() },
        }),
      ),
    onSuccess: (r) => {
      setBoarded(t.bus.boardedOk(r.seat, r.name));
      setCode('');
      refresh();
    },
    onError: () => setBoarded(null),
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/bus/trips/{id}/cancel', {
          params: { path: { id } },
          body: { reason: reason.trim() },
        }),
      ),
    onSuccess: refresh,
  });

  if (data.isPending) return <Loading />;
  if (data.isError)
    return <Failure message={errorMessage(data.error)} onRetry={() => void data.refetch()} />;
  const { trip, items } = data.data;
  return (
    <Screen refreshing={data.isRefetching} onRefresh={() => void data.refetch()}>
      <Card highlight={trip.status === 'scheduled'}>
        <View style={styles.between}>
          <Text style={styles.title}>
            {trip.fromCity} → {trip.toCity}
          </Text>
          <Badge
            label={t.bus.status[trip.status]}
            tone={trip.status === 'cancelled' ? 'danger' : 'brand'}
          />
        </View>
        <Text style={styles.body}>
          {formatDateTime(trip.departsAt)} → {formatTime(trip.arrivesAt)}
        </Text>
        <Text style={styles.muted}>{trip.departurePoint}</Text>
        <Text style={styles.muted}>
          {t.bus.sold(trip.sold, trip.seats)} · {t.bus.boardedCount(trip.boarded)}
        </Text>
      </Card>

      {trip.status !== 'cancelled' ? (
        <Card>
          <Field
            label={t.bus.code}
            value={code}
            onChangeText={(v) => setCode(v.toUpperCase())}
            autoCapitalize="characters"
            maxLength={6}
            testID="board-code"
          />
          <ErrorText message={board.error ? errorMessage(board.error) : null} />
          {boarded ? (
            <Note icon={CheckCircle2} tone="brand">
              {boarded}
            </Note>
          ) : null}
          <Button
            label={t.bus.board}
            onPress={() => board.mutate()}
            disabled={!/^[A-Za-z0-9]{6}$/.test(code.trim())}
            loading={board.isPending}
            testID="board-submit"
          />
        </Card>
      ) : null}

      <Eyebrow>{t.bus.passengers}</Eyebrow>
      {items.length === 0 ? <Text style={styles.muted}>{t.bus.noPassengers}</Text> : null}
      {items.map((p) => (
        <Card key={p.seat} testID="passenger">
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>
                {t.bus.seat(p.seat)} · {p.name}
              </Text>
              <Text style={styles.muted}>{p.ref}</Text>
            </View>
            {p.boardedAt ? <Badge label={t.bus.boarded} tone="brand" /> : null}
          </View>
        </Card>
      ))}

      {trip.status === 'scheduled' ? (
        cancelling ? (
          <Card>
            <Field
              label={t.bus.cancelReason}
              value={reason}
              onChangeText={setReason}
              maxLength={300}
              testID="trip-cancel-reason"
            />
            <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
            <Button
              label={t.bus.cancelTrip}
              variant="secondary"
              onPress={() => cancel.mutate()}
              disabled={reason.trim().length < 3}
              loading={cancel.isPending}
              testID="trip-cancel-confirm"
            />
          </Card>
        ) : (
          <Button
            label={t.bus.cancelTrip}
            variant="ghost"
            onPress={() => setCancelling(true)}
            testID="trip-cancel"
          />
        )
      ) : null}
      {cancel.data ? (
        <Note icon={CheckCircle2}>{t.bus.cancelled(cancel.data.refundedOrders)}</Note>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  flex: { flex: 1, gap: 2 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.headline, flexShrink: 1 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
