import type { RiderMission } from '@zandu/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShoppingBasket } from 'lucide-react-native';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../api';
import { formatXaf } from '../format';
import { t } from '../i18n/fr';
import { colors, font, radius, space } from '../theme';
import { Button } from '../ui/Button';
import { ErrorText, Field } from '../ui/Form';
import { Card, Eyebrow } from '../ui/kit';
import { Text } from '../ui/Text';
import { pickImage, uploadImage } from '../upload';
import { riderKeys } from './ui';

/**
 * Courses au marché, côté livreur : la liste du client et son budget ; après les achats, le
 * montant du ticket et sa photo. Le reste du budget est remboursé au client, puis on part.
 */
export function ErrandPurchase({ m }: { m: RiderMission }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [checked, setChecked] = useState<number[]>([]);
  const errand = m.errand!;
  const spent = Number(amount.replace(/\D/g, '') || 0);
  const save = useMutation({
    mutationFn: async () => {
      const uploadId = await uploadImage('errand_receipt', { uri: photo! });
      return unwrap(
        await api.POST('/v1/rider/deliveries/{id}/purchase', {
          params: { path: { id: m.orderId } },
          body: { spent, uploadId },
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: riderKeys.mission(m.orderId) });
      void queryClient.invalidateQueries({ queryKey: riderKeys.missions });
    },
  });
  const take = async (source: 'camera' | 'library') => {
    const image = await pickImage(source).catch(() => null);
    if (image) setPhoto(image.uri);
  };
  return (
    <>
      <Card testID="errand-list">
        <View style={styles.row}>
          <ShoppingBasket color={colors.brand} size={20} />
          <Text style={styles.title}>{t.errand.listTitle(errand.market)}</Text>
        </View>
        {errand.lines.map((line, i) => (
          <Text
            key={`${i}-${line}`}
            style={[styles.line, checked.includes(i) && styles.done]}
            onPress={() =>
              setChecked((c) => (c.includes(i) ? c.filter((x) => x !== i) : [...c, i]))
            }
          >
            {checked.includes(i) ? '✓' : '•'} {line}
          </Text>
        ))}
        {errand.note ? <Text style={styles.muted}>{errand.note}</Text> : null}
        <Text style={styles.budget}>{t.errand.budgetMax(formatXaf(errand.budget))}</Text>
      </Card>
      <Card highlight>
        <Eyebrow color={colors.brand}>{t.errand.receiptTitle}</Eyebrow>
        <Text style={styles.muted}>{t.errand.receiptHint}</Text>
        <Field
          label={t.errand.spent}
          value={amount}
          onChangeText={setAmount}
          keyboardType="number-pad"
          testID="errand-spent"
        />
        {spent > errand.budget ? (
          <Text style={styles.warn}>{t.errand.overBudget(formatXaf(errand.budget))}</Text>
        ) : spent > 0 ? (
          <Text style={styles.muted}>{t.errand.refund(formatXaf(errand.budget - spent))}</Text>
        ) : null}
        {photo ? <Image source={{ uri: photo }} style={styles.photo} /> : null}
        <View style={styles.row}>
          <Button
            label={photo ? t.errand.retake : t.errand.photo}
            variant="secondary"
            onPress={() => void take('camera')}
            style={styles.flex}
            testID="errand-photo"
          />
          <Button
            label={t.errand.gallery}
            variant="ghost"
            onPress={() => void take('library')}
            testID="errand-gallery"
          />
        </View>
        <ErrorText message={save.error ? errorMessage(save.error) : null} />
        <Button
          label={t.errand.confirm}
          onPress={() => save.mutate()}
          disabled={!photo || !amount || spent > errand.budget}
          loading={save.isPending}
          testID="errand-confirm"
        />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body, flex: 1 },
  line: { color: colors.text, fontSize: font.body, lineHeight: 24 },
  done: { color: colors.muted, textDecorationLine: 'line-through' },
  muted: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  budget: { color: colors.brand, fontWeight: '800', fontSize: font.body },
  warn: { color: colors.danger, fontSize: font.small, fontWeight: '700' },
  photo: { width: '100%', height: 220, borderRadius: radius.md },
});
