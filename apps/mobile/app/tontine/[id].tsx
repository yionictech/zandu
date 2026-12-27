import type { Tontine } from '@zandu/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Clock, HandCoins } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const STARTS = [1, 3, 7];

/**
 * Une tontine : membres, calendrier des tours. Le membre déclare avoir payé le bénéficiaire du
 * tour ; le bénéficiaire confirme chaque part reçue. Zandu ne touche pas l'argent.
 */
export default function TontineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const [startIn, setStartIn] = useState(1);
  const [order, setOrder] = useState<'random' | 'joined'>('random');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tontine = useQuery({
    queryKey: ['tontines', id],
    queryFn: async () => unwrap(await api.GET('/v1/tontines/{id}', { params: { path: { id } } })),
    enabled: !!user,
  });
  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/tontine/${id}` } }} />;
  if (tontine.isPending) return <Loading />;
  if (tontine.isError)
    return <Failure message={errorMessage(tontine.error)} onRetry={() => void tontine.refetch()} />;
  const tn = tontine.data;
  const me = tn.members.find((m) => m.isMe)!;
  const freq = tn.frequency === 'weekly' ? t.tontines.weekly : t.tontines.monthly;

  const run = async (key: string, call: () => Promise<Tontine>) => {
    setBusy(key);
    setError(null);
    try {
      queryClient.setQueryData(['tontines', id], await call());
      void queryClient.invalidateQueries({ queryKey: ['tontines'], exact: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const start = () =>
    run('start', async () =>
      unwrap(
        await api.POST('/v1/tontines/{id}/start', {
          params: { path: { id } },
          body: { startDate: dayFromToday(startIn), order },
        }),
      ),
    );
  const declare = (round: number) =>
    run(`declare-${round}`, async () => {
      const updated = unwrap(
        await api.POST('/v1/tontines/{id}/rounds/{round}/declare', {
          params: { path: { id, round } },
          body: reference.trim() ? { reference: reference.trim() } : {},
        }),
      );
      setReference('');
      return updated;
    });
  const confirm = (round: number, payerId: string) =>
    run(`confirm-${payerId}`, async () =>
      unwrap(
        await api.POST('/v1/tontines/{id}/rounds/{round}/confirm', {
          params: { path: { id, round } },
          body: { payerId },
        }),
      ),
    );
  const leave = async () => {
    setBusy('leave');
    try {
      unwrap(await api.POST('/v1/tontines/{id}/leave', { params: { path: { id } } }));
      void queryClient.invalidateQueries({ queryKey: ['tontines'] });
      router.replace('/cagnotte');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  // Le tour où je dois payer, et celui où je reçois.
  const current = tn.currentRound ?? 0;
  const myPayment = tn.rounds
    .filter((r) => r.round >= current && r.beneficiaryId !== me.userId)
    .map((r) => ({ r, p: r.payments.find((x) => x.payerId === me.userId)! }))
    .find(({ p }) => p && !p.declaredAt);
  const myRound = tn.rounds.find((r) => r.beneficiaryId === me.userId);
  const beneficiaryOf = (userId: string) => tn.members.find((m) => m.userId === userId);

  return (
    <Screen>
      <Stack.Screen options={{ title: tn.name }} />
      <View style={styles.wrap}>
        <Badge
          label={t.tontines.status[tn.status]!}
          tone={tn.status === 'active' ? 'brand' : 'neutral'}
        />
        <Badge label={t.tontines.membersCount(tn.members.length, tn.maxMembers)} tone="neutral" />
      </View>
      <Text style={styles.title}>{tn.name}</Text>
      <Text style={styles.muted}>
        {t.tontines.perRound(formatXaf(tn.amount), freq)} ·{' '}
        {t.tontines.potAmount(formatXaf(tn.potAmount))}
      </Text>
      <ErrorText message={error} />

      {tn.status === 'forming' ? (
        <Card>
          <Text style={styles.code} testID="tontine-code">
            {tn.code}
          </Text>
          <Text style={styles.muted}>{t.tontines.code(tn.code)}</Text>
          {tn.mine ? (
            <>
              <Eyebrow>{t.tontines.startDate}</Eyebrow>
              <View style={styles.wrap}>
                {STARTS.map((n) => (
                  <Chip
                    key={n}
                    label={n === 1 ? t.tontines.tomorrow : t.tontines.inDays(n)}
                    selected={startIn === n}
                    onPress={() => setStartIn(n)}
                  />
                ))}
              </View>
              <Eyebrow>{t.tontines.order}</Eyebrow>
              <View style={styles.wrap}>
                <Chip
                  label={t.tontines.random}
                  selected={order === 'random'}
                  onPress={() => setOrder('random')}
                />
                <Chip
                  label={t.tontines.joined}
                  selected={order === 'joined'}
                  onPress={() => setOrder('joined')}
                  testID="tontine-order-joined"
                />
              </View>
              <Button
                label={t.tontines.start}
                onPress={() => void start()}
                loading={busy === 'start'}
                disabled={tn.members.length < 2}
                testID="tontine-start"
              />
            </>
          ) : (
            <Button
              label={t.tontines.leave}
              variant="secondary"
              onPress={() => void leave()}
              loading={busy === 'leave'}
            />
          )}
        </Card>
      ) : null}

      {tn.status === 'finished' ? <Note icon={Check}>{t.tontines.finished}</Note> : null}

      {myPayment ? (
        <Card>
          <Eyebrow>{`${t.tontines.round(myPayment.r.round + 1)} · ${formatDay(myPayment.r.dueDate)}`}</Eyebrow>
          <Text style={styles.body}>
            {t.tontines.payTo(
              formatXaf(tn.amount),
              myPayment.r.beneficiary,
              displayPhone(beneficiaryOf(myPayment.r.beneficiaryId)?.phone ?? ''),
            )}
          </Text>
          <Field
            label={t.tontines.reference}
            value={reference}
            onChangeText={setReference}
            maxLength={80}
            testID="tontine-reference"
          />
          <Button
            label={t.tontines.declare}
            onPress={() => void declare(myPayment.r.round)}
            loading={busy === `declare-${myPayment.r.round}`}
            testID="tontine-declare"
          />
        </Card>
      ) : null}

      {myRound && myRound.payments.some((p) => !p.confirmedAt) && tn.status === 'active' ? (
        <Card>
          <Eyebrow>{`${t.tontines.toConfirm} · ${t.tontines.round(myRound.round + 1)}`}</Eyebrow>
          {myRound.payments.map((p) => (
            <View key={p.payerId} style={styles.payRow}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>{p.payer}</Text>
                <Text style={styles.muted}>
                  {p.confirmedAt
                    ? t.tontines.confirmedByBeneficiary
                    : p.declaredAt
                      ? `${t.tontines.declared}${p.reference ? ` · ${p.reference}` : ''}`
                      : t.tontines.notYet}
                </Text>
              </View>
              {p.confirmedAt ? (
                <Check color={colors.brand} size={20} />
              ) : (
                <Button
                  label={t.tontines.confirm}
                  variant={p.declaredAt ? 'primary' : 'secondary'}
                  onPress={() => void confirm(myRound.round, p.payerId)}
                  loading={busy === `confirm-${p.payerId}`}
                  testID={`tontine-confirm-${p.payer}`}
                />
              )}
            </View>
          ))}
        </Card>
      ) : null}

      {tn.rounds.length ? (
        <>
          <Eyebrow>{t.tontines.calendar}</Eyebrow>
          {tn.rounds.map((r) => {
            const done = r.payments.filter((p) => p.confirmedAt).length;
            const isCurrent = r.round === tn.currentRound && tn.status === 'active';
            return (
              <View
                key={r.round}
                style={[styles.round, isCurrent && styles.roundCurrent]}
                testID={`tontine-round-${r.round}`}
              >
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>
                    {t.tontines.round(r.round + 1)} · {formatDay(r.dueDate)}
                  </Text>
                  <Text style={styles.muted}>
                    {t.tontines.beneficiary(
                      r.beneficiaryId === me.userId ? t.tontines.you : r.beneficiary,
                    )}{' '}
                    · {done} / {r.payments.length}
                  </Text>
                </View>
                {r.complete ? (
                  <Check color={colors.brand} size={20} />
                ) : isCurrent ? (
                  <Badge label={t.tontines.current} tone="waiting" />
                ) : (
                  <Clock color={colors.muted} size={18} />
                )}
              </View>
            );
          })}
        </>
      ) : (
        <>
          <Eyebrow>{t.tontines.members}</Eyebrow>
          {tn.members.map((m) => (
            <Text key={m.userId} style={styles.body}>
              {m.name}
              {m.isMe ? ` (${t.tontines.you})` : ''}
            </Text>
          ))}
        </>
      )}
      <Note icon={HandCoins}>{t.tontines.rule}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  code: {
    color: colors.text,
    fontWeight: '800',
    fontSize: font.title,
    letterSpacing: 4,
    textAlign: 'center',
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  round: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  roundCurrent: { borderColor: colors.waiting },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
