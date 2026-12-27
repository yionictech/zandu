import { useQueryClient } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { Info } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Eyebrow, Note } from '../../src/ui/kit';
import { Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const PURPOSES = ['mariage', 'deuil', 'anniversaire', 'sante', 'projet', 'autre'] as const;
const DURATIONS = [7, 14, 30, 60, 90];

/** Ouvrir une cagnotte : motif, titre, objectif, durée ; versement sur mon Mobile Money. */
export default function NewPot() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>('mariage');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [goal, setGoal] = useState('');
  const [days, setDays] = useState(30);
  const [operator, setOperator] = useState<'mtn' | 'airtel'>('mtn');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/cagnotte/nouvelle' } }} />;
  const deadline = dayFromToday(days);
  const goalValue = Number(goal.replace(/\D/g, ''));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const pot = unwrap(
        await api.POST('/v1/pots', {
          body: {
            title: title.trim(),
            purpose,
            deadline,
            payoutOperator: operator,
            ...(description.trim() ? { description: description.trim() } : {}),
            ...(goalValue >= 1000 ? { goal: goalValue } : {}),
          },
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ['pots'] });
      router.replace(`/cagnotte/${pot.code}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <>
          <ErrorText message={error} />
          <Button
            label={t.pots.create}
            onPress={() => void submit()}
            loading={busy}
            disabled={title.trim().length < 3}
            testID="pot-create"
          />
        </>
      }
    >
      <View style={styles.wrap}>
        {PURPOSES.map((p) => (
          <Chip
            key={p}
            label={t.pots.purpose[p]!}
            selected={purpose === p}
            onPress={() => setPurpose(p)}
            testID={`pot-purpose-${p}`}
          />
        ))}
      </View>
      <Field
        label={t.pots.titleField}
        value={title}
        onChangeText={setTitle}
        maxLength={100}
        testID="pot-title"
      />
      <Field
        label={t.pots.description}
        value={description}
        onChangeText={setDescription}
        maxLength={2000}
        multiline
        testID="pot-description"
      />
      <Field
        label={t.pots.goal}
        value={goal}
        onChangeText={setGoal}
        keyboardType="number-pad"
        testID="pot-goal"
      />
      <Eyebrow>{t.pots.duration}</Eyebrow>
      <View style={styles.wrap}>
        {DURATIONS.map((d) => (
          <Chip
            key={d}
            label={t.pots.days(d)}
            selected={days === d}
            onPress={() => setDays(d)}
            testID={`pot-days-${d}`}
          />
        ))}
      </View>
      <Text style={styles.muted}>{t.pots.until(formatDay(deadline))}</Text>
      <Eyebrow>{t.pots.payTo}</Eyebrow>
      <View style={styles.wrap}>
        <Chip label="MTN MoMo" selected={operator === 'mtn'} onPress={() => setOperator('mtn')} />
        <Chip
          label="Airtel Money"
          selected={operator === 'airtel'}
          onPress={() => setOperator('airtel')}
        />
      </View>
      <Text style={styles.muted}>{displayPhone(user.phone)}</Text>
      <Note icon={Info}>{t.pots.fee}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  muted: { color: colors.muted, fontSize: font.small },
});
