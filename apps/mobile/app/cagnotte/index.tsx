import { useQuery } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { HandCoins, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { formatDay } from '../../src/stayDates';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Accueil « Tontine et cagnotte » : un code reçu, mes tontines, mes cagnottes. */
export default function PotsHome() {
  const router = useRouter();
  const { ready, user } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tontines = useQuery({
    queryKey: ['tontines'],
    queryFn: async () => unwrap(await api.GET('/v1/tontines')),
    enabled: !!user,
  });
  const pots = useQuery({
    queryKey: ['pots', 'mine'],
    queryFn: async () => unwrap(await api.GET('/v1/pots')),
    enabled: !!user,
  });
  if (!ready) return <Loading />;
  if (!user) return <Redirect href={{ pathname: '/connexion', params: { next: '/cagnotte' } }} />;

  const clean = code.trim().toUpperCase();
  const valid = /^[A-Z2-9]{6}$/.test(clean);
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const tn = unwrap(await api.POST('/v1/tontines/join', { body: { code: clean } }));
      void tontines.refetch();
      router.push(`/tontine/${tn.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Text style={styles.intro}>{t.pots.intro}</Text>
      <Card>
        <Field
          label={t.pots.code}
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          maxLength={6}
          testID="pots-code"
        />
        <ErrorText message={error} />
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button
              label={t.pots.openPot}
              variant="secondary"
              disabled={!valid}
              onPress={() => router.push(`/cagnotte/${clean}`)}
              testID="pots-open"
            />
          </View>
          <View style={styles.flex}>
            <Button
              label={t.pots.joinTontine}
              variant="secondary"
              disabled={!valid}
              loading={busy}
              onPress={() => void join()}
              testID="pots-join"
            />
          </View>
        </View>
      </Card>

      <Eyebrow>{t.pots.myTontines}</Eyebrow>
      {tontines.isPending ? (
        <Loading />
      ) : (tontines.data?.items ?? []).length === 0 ? (
        <Text style={styles.muted}>{t.pots.noneTontine}</Text>
      ) : (
        tontines.data!.items.map((tn) => (
          <Pressable
            key={tn.id}
            onPress={() => router.push(`/tontine/${tn.id}`)}
            accessibilityRole="button"
            testID={`tontine-${tn.name}`}
          >
            <Card>
              <View style={styles.row}>
                <Users color={colors.brand} size={22} />
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{tn.name}</Text>
                  <Text style={styles.muted}>
                    {t.tontines.perRound(
                      formatXaf(tn.amount),
                      tn.frequency === 'weekly' ? t.tontines.weekly : t.tontines.monthly,
                    )}{' '}
                    · {t.tontines.membersCount(tn.members, tn.maxMembers)}
                  </Text>
                </View>
                <Badge
                  label={t.tontines.status[tn.status]!}
                  tone={tn.status === 'active' ? 'brand' : 'neutral'}
                />
              </View>
            </Card>
          </Pressable>
        ))
      )}
      <Button
        label={t.pots.newTontine}
        variant="secondary"
        onPress={() => router.push('/tontine/nouvelle')}
        testID="tontine-new"
      />

      <Eyebrow>{t.pots.myPots}</Eyebrow>
      {pots.isPending ? (
        <Loading />
      ) : (pots.data?.items ?? []).length === 0 ? (
        <Text style={styles.muted}>{t.pots.nonePot}</Text>
      ) : (
        pots.data!.items.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => router.push(`/cagnotte/${p.code}`)}
            accessibilityRole="button"
            testID={`pot-${p.title}`}
          >
            <Card>
              <View style={styles.row}>
                <HandCoins color={colors.brand} size={22} />
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{p.title}</Text>
                  <Text style={styles.muted}>
                    {t.pots.collected(formatXaf(p.collected))} ·{' '}
                    {t.pots.until(formatDay(p.deadline))}
                  </Text>
                </View>
                <Badge
                  label={p.status === 'open' ? t.pots.open : t.pots.closed}
                  tone={p.status === 'open' ? 'brand' : 'neutral'}
                />
              </View>
            </Card>
          </Pressable>
        ))
      )}
      <Button
        label={t.pots.newPot}
        onPress={() => router.push('/cagnotte/nouvelle')}
        testID="pot-new"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { color: colors.muted, fontSize: font.small },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
