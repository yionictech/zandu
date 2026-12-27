import { useMutation } from '@tanstack/react-query';
import { FARM } from '@zandu/domain';
import { Sprout } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../api';
import { t } from '../i18n/fr';
import { dayFromToday } from '../stayDates';
import { colors, font, space } from '../theme';
import { Button } from '../ui/Button';
import { Chip, ErrorText, Field } from '../ui/Form';
import { Card } from '../ui/kit';
import { Text } from '../ui/Text';

type Unit = (typeof FARM.units)[number];

/** Produit d'un producteur : unité de vente du marché (prix au kg, au régime…) et récolte. */
export function FarmProductCard({
  productId,
  unit,
  harvestedAt,
  onSaved,
}: {
  productId: string;
  unit: Unit | null;
  harvestedAt: string | null;
  onSaved: () => void;
}) {
  const [value, setValue] = useState<Unit | null>(unit);
  const [date, setDate] = useState(harvestedAt ?? '');
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PATCH('/v1/seller/products/{id}', {
          params: { path: { id: productId } },
          body: { unit: value, harvestedAt: date.trim() || null },
        }),
      ),
    onSuccess: onSaved,
  });
  return (
    <Card testID="farm-product-card">
      <View style={styles.head}>
        <Sprout color={colors.brand} size={18} />
        <Text style={styles.title}>{t.farm.productCard}</Text>
      </View>
      <Text style={styles.muted}>{t.farm.productUnit}</Text>
      <View style={styles.wrap}>
        <Chip label={t.farm.noUnit} selected={!value} onPress={() => setValue(null)} />
        {FARM.units.map((u) => (
          <Chip
            key={u}
            label={t.farm.unit[u]!}
            selected={value === u}
            onPress={() => setValue(u)}
            testID={`farm-unit-${u}`}
          />
        ))}
      </View>
      <View style={styles.wrap}>
        <Chip
          label={t.farm.today}
          selected={date === dayFromToday(0)}
          onPress={() => setDate(dayFromToday(0))}
          testID="farm-harvest-today"
        />
        <Chip
          label={t.farm.yesterday}
          selected={date === dayFromToday(-1)}
          onPress={() => setDate(dayFromToday(-1))}
        />
      </View>
      <Field
        label={t.farm.harvestDate}
        value={date}
        onChangeText={setDate}
        maxLength={10}
        testID="farm-harvest-date"
      />
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      <Button
        label={t.farm.productSave}
        variant="secondary"
        onPress={() => save.mutate()}
        loading={save.isPending}
        testID="farm-product-save"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  muted: { color: colors.muted, fontSize: font.small },
});
