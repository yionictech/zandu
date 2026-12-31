import { useMutation } from '@tanstack/react-query';
import { Package } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../api';
import { t } from '../i18n/fr';
import { colors, font, space } from '../theme';
import { Button } from '../ui/Button';
import { ErrorText, Field } from '../ui/Form';
import { Card } from '../ui/kit';
import { Text } from '../ui/Text';

/** Produit d'un grossiste : unités par carton et minimum de cartons par commande. */
export function WholesaleProductCard({
  productId,
  packSize,
  minQuantity,
  onSaved,
}: {
  productId: string;
  packSize: number | null;
  minQuantity: number;
  onSaved: () => void;
}) {
  const [size, setSize] = useState(packSize ? String(packSize) : '');
  const [min, setMin] = useState(String(minQuantity));
  const digits = (s: string) => Number(s.replace(/\D/g, '')) || 0;
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PATCH('/v1/seller/products/{id}', {
          params: { path: { id: productId } },
          body: { packSize: digits(size) || null, minQuantity: Math.max(1, digits(min)) },
        }),
      ),
    onSuccess: onSaved,
  });
  return (
    <Card testID="wholesale-product-card">
      <View style={styles.head}>
        <Package color={colors.brand} size={18} />
        <Text style={styles.title}>{t.wholesale.productCard}</Text>
      </View>
      <Field
        label={t.wholesale.packSize}
        value={size}
        onChangeText={setSize}
        keyboardType="number-pad"
        testID="wholesale-pack-size"
      />
      <Field
        label={t.wholesale.minQuantity}
        value={min}
        onChangeText={setMin}
        keyboardType="number-pad"
        testID="wholesale-min-quantity"
      />
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      <Button
        label={t.wholesale.productSave}
        variant="secondary"
        onPress={() => save.mutate()}
        loading={save.isPending}
        testID="wholesale-product-save"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
});
