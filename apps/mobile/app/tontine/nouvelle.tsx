import { useQueryClient } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { HandCoins } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Eyebrow, Note } from '../../src/ui/kit';
import { Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const SIZES = [4, 6, 8, 10, 12];

/** Créer une tontine : part, fréquence, nombre de membres ; le code se partage ensuite. */
export default function NewTontine() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('10000');
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>('weekly');
  const [size, setSize] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/tontine/nouvelle' } }} />;
  const share = Number(amount.replace(/\D/g, ''));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const tn = unwrap(
        await api.POST('/v1/tontines', {
          body: { name: name.trim(), amount: share, frequency, maxMembers: size },
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ['tontines'] });
      router.replace(`/tontine/${tn.id}`);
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
            label={t.tontines.create}
            onPress={() => void submit()}
            loading={busy}
            disabled={name.trim().length < 3 || share < 1000}
            testID="tontine-create"
          />
        </>
      }
    >
      <Field
        label={t.tontines.name}
        value={name}
        onChangeText={setName}
        maxLength={80}
        testID="tontine-name"
      />
      <Field
        label={t.tontines.share}
        value={amount}
        onChangeText={setAmount}
        keyboardType="number-pad"
        testID="tontine-amount"
      />
      <Eyebrow>{t.tontines.frequency}</Eyebrow>
      <View style={styles.wrap}>
        <Chip
          label={t.tontines.weekly}
          selected={frequency === 'weekly'}
          onPress={() => setFrequency('weekly')}
        />
        <Chip
          label={t.tontines.monthly}
          selected={frequency === 'monthly'}
          onPress={() => setFrequency('monthly')}
          testID="tontine-monthly"
        />
      </View>
      <Eyebrow>{t.tontines.members}</Eyebrow>
      <View style={styles.wrap}>
        {SIZES.map((n) => (
          <Chip
            key={n}
            label={String(n)}
            selected={size === n}
            onPress={() => setSize(n)}
            testID={`tontine-size-${n}`}
          />
        ))}
      </View>
      {share >= 1000 ? (
        <Text style={styles.muted}>{t.tontines.potAmount(formatXaf(share * (size - 1)))}</Text>
      ) : null}
      <Note icon={HandCoins}>{t.tontines.rule}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  muted: { color: colors.muted, fontSize: font.small },
});
