import { useQuery } from '@tanstack/react-query';
import { FARM } from '@zandu/domain';
import { useRouter } from 'expo-router';
import { BadgeCheck, MapPin, Sprout } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, radius, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

type Crop = (typeof FARM.crops)[number];

/** Direct du producteur : producteurs par production, les plus sûrs en tête. */
export default function FarmsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const [crop, setCrop] = useState<Crop | null>(null);
  const list = useQuery({
    queryKey: ['farms', city, crop],
    queryFn: async () =>
      unwrap(await api.GET('/v1/farms', { params: { query: { city, ...(crop ? { crop } : {}) } } }))
        .items,
  });
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.farm.intro}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          <Chip label={t.farm.all} selected={!crop} onPress={() => setCrop(null)} />
          {FARM.crops.map((c) => (
            <Chip
              key={c}
              label={t.farm.crop[c]!}
              selected={crop === c}
              onPress={() => setCrop(c)}
              testID={`farm-crop-${c}`}
            />
          ))}
        </View>
      </ScrollView>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.farm.none} />
      ) : (
        list.data.map((f) => (
          <Pressable
            key={f.id}
            onPress={() => router.push(`/producteurs/${f.id}`)}
            accessibilityRole="button"
            testID={`farm-${f.shopName}`}
          >
            <Card>
              <View style={styles.row}>
                <ProductImage uri={f.coverImage} title={f.shopName} style={styles.thumb} />
                <View style={styles.flex}>
                  <View style={styles.line}>
                    {f.verified ? <BadgeCheck color={colors.brand} size={16} /> : null}
                    <Text style={styles.cardTitle}>{f.shopName}</Text>
                  </View>
                  <View style={styles.line}>
                    <MapPin color={colors.muted} size={14} />
                    <Text style={styles.muted}>{t.farm.from(f.village, f.department)}</Text>
                  </View>
                  <View style={styles.line}>
                    <Sprout color={colors.brand} size={14} />
                    <Text style={styles.muted}>{t.farm.products(f.productCount)}</Text>
                  </View>
                  {f.minPrice ? (
                    <Text style={styles.price}>{t.farm.fromPrice(formatXaf(f.minPrice))}</Text>
                  ) : null}
                </View>
              </View>
              <View style={styles.wrap}>
                {f.crops.map((c) => (
                  <Badge key={c} label={t.farm.crop[c]!} tone="neutral" />
                ))}
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space.sm },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  flex: { flex: 1, gap: 4 },
  thumb: { width: 76, height: 76, borderRadius: radius.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
