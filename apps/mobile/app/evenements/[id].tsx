import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { CalendarDays, MapPin, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText } from '../../src/ui/Form';
import { Card, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';

const MAX = 10;

/** Un événement : affiche, date, lieu, catégories de billets à choisir, paiement. */
export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const event = useQuery({
    queryKey: ['events', 'one', id],
    queryFn: async () => unwrap(await api.GET('/v1/events/{id}', { params: { path: { id } } })),
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/evenements/${id}` } }} />;
  if (event.isPending) return <Loading />;
  if (event.isError)
    return <Failure message={errorMessage(event.error)} onRetry={() => void event.refetch()} />;
  const e = event.data;
  const lines = e.tiers.filter((x) => (qty[x.id] ?? 0) > 0);
  const count = lines.reduce((n, x) => n + qty[x.id]!, 0);
  const total = lines.reduce((n, x) => n + x.price * qty[x.id]!, 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/events/{id}/orders', {
          params: { path: { id } },
          body: { items: lines.map((x) => ({ tierId: x.id, quantity: qty[x.id]! })) },
        }),
      );
      router.replace(`/paiement/${created.checkoutId}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <>
          <View style={styles.totalRow}>
            <Text style={styles.muted}>{count ? t.events.count(count) : t.events.pick}</Text>
            <Text style={styles.total} testID="event-total">
              {formatXaf(total)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={count ? t.events.pay(formatXaf(total)) : t.events.pick}
            onPress={() => void submit()}
            disabled={!count || e.status !== 'scheduled'}
            loading={busy}
            testID="event-pay"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: t.events.title }} />
      <ProductImage uri={e.poster ?? null} title={e.title} style={styles.poster} />
      <Text style={styles.title}>{e.title}</Text>
      <View style={styles.line}>
        <CalendarDays color={colors.muted} size={16} />
        <Text style={styles.body}>{formatDateTime(e.startsAt)}</Text>
      </View>
      <View style={styles.line}>
        <MapPin color={colors.muted} size={16} />
        <Text style={styles.body}>
          {e.venue}, {e.city}
        </Text>
      </View>
      <Text style={styles.muted}>{t.events.by(e.organizer.name)}</Text>
      {e.description ? <Text style={styles.body}>{e.description}</Text> : null}
      <Card>
        <Text style={styles.cardTitle}>{t.events.choose}</Text>
        {e.tiers.map((x) => (
          <View key={x.id} testID={`event-tier-${x.name}`} style={styles.tier}>
            <Stepper
              label={x.name}
              hint={`${formatXaf(x.price)} · ${t.events.left(x.left)}`}
              value={qty[x.id] ?? 0}
              onChange={(n) => setQty((q) => ({ ...q, [x.id]: n }))}
              min={0}
              max={Math.min(x.left, MAX - count + (qty[x.id] ?? 0))}
            />
          </View>
        ))}
        <Text style={styles.muted}>{t.events.max}</Text>
      </Card>
      <Note icon={ShieldCheck}>{t.events.refundRule}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  poster: { width: '100%', aspectRatio: 1.6, borderRadius: radius.lg },
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  tier: { paddingVertical: 4 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
