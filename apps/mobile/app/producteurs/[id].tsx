import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { BadgeCheck, CalendarDays, MapPin, ShieldCheck } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Banner } from '../../src/ui/Banner';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductTile } from '../../src/ui/ProductTile';
import { Text } from '../../src/ui/Text';

/** Un producteur : d'où viennent ses produits, quand il est au marché, ses récoltes en vente. */
export default function FarmScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const farm = useQuery({
    queryKey: ['farms', 'one', id],
    queryFn: async () => unwrap(await api.GET('/v1/farms/{id}', { params: { path: { id } } })),
  });
  if (farm.isPending) return <Loading />;
  if (farm.isError)
    return <Failure message={errorMessage(farm.error)} onRetry={() => void farm.refetch()} />;
  const f = farm.data;
  return (
    <Screen refreshing={farm.isRefetching} onRefresh={() => void farm.refetch()}>
      <Stack.Screen options={{ title: f.shopName }} />
      <View style={styles.line}>
        {f.verified ? <BadgeCheck color={colors.brand} size={18} /> : null}
        <Text style={styles.title}>{f.shopName}</Text>
      </View>
      <View style={styles.line}>
        <MapPin color={colors.muted} size={16} />
        <Text style={styles.body}>{t.farm.from(f.village, f.department)}</Text>
      </View>
      {f.marketDays.length ? (
        <View style={styles.line}>
          <CalendarDays color={colors.muted} size={16} />
          <Text style={styles.body}>
            {t.farm.marketDays(f.market, f.marketDays.map((d) => t.farm.weekday[d]).join(', '))}
          </Text>
        </View>
      ) : null}
      <View style={styles.wrap}>
        {f.crops.map((c) => (
          <Badge key={c} label={t.farm.crop[c]!} tone="neutral" />
        ))}
      </View>
      {f.about ? <Text style={styles.body}>{f.about}</Text> : null}
      {!f.open ? <Banner message={t.farm.closed} /> : null}
      <Card>
        <Note icon={ShieldCheck}>{t.farm.intro}</Note>
      </Card>
      <Eyebrow>{t.farm.products(f.products.length)}</Eyebrow>
      <View style={styles.grid}>
        {f.products.map((p) => (
          <View key={p.id} style={styles.cell}>
            <ProductTile product={p} />
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  body: { color: colors.text, fontSize: font.body },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  cell: { width: '47%' },
});
