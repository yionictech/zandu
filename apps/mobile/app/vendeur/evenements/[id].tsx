import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatDateTime } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { colors, font, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../../src/ui/kit';
import { Failure, Loading, Screen } from '../../../src/ui/Layout';
import { RequireRole } from '../../../src/ui/RequireRole';
import { Text } from '../../../src/ui/Text';

/**
 * Un événement côté organisateur : vente et entrées, contrôle à l'entrée (texte du QR code lu
 * par le lecteur du téléphone, ou code de secours saisi), annulation avec remboursement.
 */
export default function OrganizerEventScreen() {
  return (
    <RequireRole role="seller">
      <Control />
    </RequireRole>
  );
}

function Control() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [ok, setOk] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const event = useQuery({
    queryKey: ['events', 'mine', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/seller/events/{id}', { params: { path: { id } } })),
    refetchInterval: 15_000,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['events'] });
  const check = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/events/{id}/check-in', {
          params: { path: { id } },
          body: { code: code.trim() },
        }),
      ),
    onSuccess: (r) => {
      setOk(t.events.valid(r.tier, r.holder));
      setCode('');
      refresh();
    },
    onError: () => setOk(null),
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/events/{id}/cancel', {
          params: { path: { id } },
          body: { reason: reason.trim() },
        }),
      ),
    onSuccess: refresh,
  });

  if (event.isPending) return <Loading />;
  if (event.isError)
    return <Failure message={errorMessage(event.error)} onRetry={() => void event.refetch()} />;
  const e = event.data;
  return (
    <Screen refreshing={event.isRefetching} onRefresh={() => void event.refetch()}>
      <Stack.Screen options={{ title: e.title }} />
      <Card highlight={e.status === 'scheduled'}>
        <View style={styles.between}>
          <Text style={styles.title}>{e.title}</Text>
          <Badge
            label={t.events.status[e.status]!}
            tone={e.status === 'cancelled' ? 'danger' : 'brand'}
          />
        </View>
        <Text style={styles.body}>{formatDateTime(e.startsAt)}</Text>
        <Text style={styles.muted}>
          {e.venue}, {e.city}
        </Text>
        <Text style={styles.body} testID="organizer-stats">
          {t.events.sold(e.sold, e.capacity)} · {t.events.checkedIn(e.checkedIn)}
        </Text>
        {e.tiers.map((x) => (
          <Text key={x.id} style={styles.muted}>
            {x.name} : {t.events.left(x.left)}
          </Text>
        ))}
      </Card>

      {e.status === 'scheduled' ? (
        <Card>
          <Eyebrow>{t.events.control}</Eyebrow>
          <Text style={styles.muted}>{t.events.controlHint}</Text>
          <Field
            label={t.events.code}
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            maxLength={120}
            testID="check-in-code"
          />
          <ErrorText message={check.error ? errorMessage(check.error) : null} />
          {ok ? (
            <View testID="check-in-ok">
              <Note icon={CheckCircle2} tone="brand">
                {ok}
              </Note>
            </View>
          ) : null}
          <Button
            label={t.events.check}
            onPress={() => check.mutate()}
            disabled={code.trim().length < 6}
            loading={check.isPending}
            testID="check-in-submit"
          />
        </Card>
      ) : null}

      {e.status === 'scheduled' ? (
        cancelling ? (
          <Card>
            <Field
              label={t.events.cancelReason}
              value={reason}
              onChangeText={setReason}
              maxLength={300}
              testID="event-cancel-reason"
            />
            <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
            <Button
              label={t.events.cancelConfirm}
              variant="secondary"
              onPress={() => cancel.mutate()}
              disabled={reason.trim().length < 3}
              loading={cancel.isPending}
              testID="event-cancel-confirm"
            />
          </Card>
        ) : (
          <Button
            label={t.events.cancelEvent}
            variant="secondary"
            onPress={() => setCancelling(true)}
            testID="event-cancel-open"
          />
        )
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
  title: { flex: 1, color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
