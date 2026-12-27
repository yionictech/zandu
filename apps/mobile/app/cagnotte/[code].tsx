import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Lock } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Platform, Share, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';
import { Toggle } from '../../src/seller/ui';

const AMOUNTS = [2000, 5000, 10_000, 25_000];

/** Page d'une cagnotte : progression, derniers dons, don par Mobile Money ; clôture. */
export default function PotScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const [amount, setAmount] = useState(5000);
  const [other, setOther] = useState('');
  const [message, setMessage] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pot = useQuery({
    queryKey: ['pots', 'one', code],
    queryFn: async () =>
      unwrap(await api.GET('/v1/pots/{code}', { params: { path: { code: code.toUpperCase() } } })),
  });
  if (pot.isPending) return <Loading />;
  if (pot.isError)
    return <Failure message={errorMessage(pot.error)} onRetry={() => void pot.refetch()} />;
  const p = pot.data;
  const chosen = other ? Number(other.replace(/\D/g, '')) : amount;
  const progress = p.goal ? Math.min(1, p.collected / p.goal) : null;

  const give = async () => {
    if (!user) {
      router.push({ pathname: '/connexion', params: { next: `/cagnotte/${p.code}` } });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/pots/{code}/donations', {
          params: { path: { code: p.code } },
          body: {
            amount: chosen,
            anonymous,
            ...(message.trim() ? { message: message.trim() } : {}),
          },
        }),
      );
      router.push({
        pathname: '/paiement/[checkoutId]',
        params: { checkoutId: created.checkoutId, pot: p.code },
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      unwrap(await api.POST('/v1/pots/{id}/close', { params: { path: { id: p.id } } }));
      void queryClient.invalidateQueries({ queryKey: ['pots'] });
      void pot.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const askClose = () => {
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(t.pots.closeConfirm) ?? true) void close();
      return;
    }
    Alert.alert(t.pots.close, t.pots.closeConfirm, [
      { text: 'Annuler', style: 'cancel' },
      { text: t.pots.close, style: 'destructive', onPress: () => void close() },
    ]);
  };

  const open = p.status === 'open';
  return (
    <Screen
      footer={
        open && !p.mine ? (
          <>
            <ErrorText message={error} />
            <Button
              label={t.pots.pay(formatXaf(chosen || 0))}
              onPress={() => void give()}
              loading={busy}
              disabled={!chosen || chosen < 500}
              testID="pot-give"
            />
          </>
        ) : open && p.mine ? (
          <>
            <ErrorText message={error} />
            <Button
              label={t.pots.close}
              variant="secondary"
              onPress={askClose}
              loading={busy}
              testID="pot-close"
            />
          </>
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: t.pots.purpose[p.purpose] ?? t.pots.title }} />
      <View style={styles.wrap}>
        <Badge label={t.pots.purpose[p.purpose]!} tone="neutral" />
        <Badge label={open ? t.pots.open : t.pots.closed} tone={open ? 'brand' : 'neutral'} />
      </View>
      <Text style={styles.title}>{p.title}</Text>
      <Text style={styles.muted}>
        {t.pots.by(p.organizer)} · {t.pots.until(formatDay(p.deadline))}
      </Text>
      <Card>
        <Text style={styles.collected} testID="pot-collected">
          {t.pots.collected(formatXaf(p.collected))}
        </Text>
        <Text style={styles.muted}>
          {p.goal ? `${t.pots.ofGoal(formatXaf(p.goal))} · ` : ''}
          {t.pots.donors(p.donors)}
        </Text>
        {progress !== null ? (
          <View style={styles.track} accessibilityLabel={`${Math.round(progress * 100)} %`}>
            <View style={[styles.bar, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        ) : null}
      </Card>
      {p.description ? <Text style={styles.body}>{p.description}</Text> : null}
      {p.mine ? (
        <Card>
          <Text style={styles.body}>{t.pots.share(p.code)}</Text>
          <Text style={styles.code} testID="pot-code">
            {p.code}
          </Text>
          <Button
            label={t.pots.shareButton}
            variant="secondary"
            onPress={() => void Share.share({ message: t.pots.shareText(p.title, p.code) })}
          />
        </Card>
      ) : null}
      {!open && p.mine ? <Note icon={Lock}>{t.pots.closedNote}</Note> : null}
      {open && !p.mine ? (
        <>
          <Eyebrow>{t.pots.give}</Eyebrow>
          <View style={styles.wrap}>
            {AMOUNTS.map((a) => (
              <Chip
                key={a}
                label={formatXaf(a)}
                selected={!other && amount === a}
                onPress={() => {
                  setOther('');
                  setAmount(a);
                }}
                testID={`pot-amount-${a}`}
              />
            ))}
          </View>
          <Field
            label={t.pots.other}
            value={other}
            onChangeText={setOther}
            keyboardType="number-pad"
            testID="pot-other"
          />
          <Field
            label={t.pots.message}
            value={message}
            onChangeText={setMessage}
            maxLength={300}
            testID="pot-message"
          />
          <View style={styles.row}>
            <Text style={[styles.body, styles.flex]}>{t.pots.anonymous}</Text>
            <Toggle
              value={anonymous}
              onChange={setAnonymous}
              label={t.pots.anonymous}
              testID="pot-anonymous"
            />
          </View>
          <Note icon={Lock}>{t.pots.guarantee}</Note>
        </>
      ) : null}
      {p.donations.length ? (
        <>
          <Eyebrow>{t.pots.recent}</Eyebrow>
          {p.donations.map((d, i) => (
            <View key={i} style={styles.donation}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>{d.name ?? t.pots.anonymousName}</Text>
                {d.message ? <Text style={styles.muted}>« {d.message} »</Text> : null}
              </View>
              <Text style={styles.cardTitle}>{formatXaf(d.amount)}</Text>
            </View>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  collected: { color: colors.brand, fontWeight: '800', fontSize: font.title },
  code: {
    color: colors.text,
    fontWeight: '800',
    fontSize: font.title,
    letterSpacing: 4,
    textAlign: 'center',
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1, gap: 2 },
  track: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    overflow: 'hidden',
  },
  bar: { height: 8, borderRadius: radius.pill, backgroundColor: colors.brand },
  donation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
