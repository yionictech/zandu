import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Moon, ShieldCheck } from 'lucide-react-native';
import { FlatList, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatTime } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Badge, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading } from '../../src/ui/Layout';
import { ProductTile } from '../../src/ui/ProductTile';
import { Text } from '../../src/ui/Text';

/** Une pharmacie : garde en cours, produits sans ordonnance. */
export default function PharmacyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const pharmacies = useQuery({
    queryKey: ['pharmacies'],
    queryFn: async () => unwrap(await api.GET('/v1/pharmacies')).items,
  });
  const shelf = useQuery({
    queryKey: ['products', 'pharmacy', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/products', { params: { query: { sellerId: id, limit: 50 } } }))
        .items,
  });
  const p = pharmacies.data?.find((x) => x.id === id);
  if (shelf.isPending) return <Loading />;
  if (shelf.isError)
    return <Failure message={errorMessage(shelf.error)} onRetry={() => void shelf.refetch()} />;
  return (
    <FlatList
      data={shelf.data}
      keyExtractor={(x) => x.id}
      numColumns={2}
      renderItem={({ item }) => <ProductTile product={item} />}
      contentContainerStyle={styles.list}
      refreshing={shelf.isRefetching}
      onRefresh={() => void shelf.refetch()}
      ListHeaderComponent={
        <View style={styles.header}>
          <Stack.Screen options={{ title: p?.shopName ?? t.pharmacy.title }} />
          {p ? (
            <>
              <View style={styles.row}>
                <Badge
                  label={
                    p.onDuty ? t.pharmacy.onDuty : p.openNow ? t.pharmacy.open : t.pharmacy.closed
                  }
                  tone={p.onDuty ? 'brand' : 'neutral'}
                />
                <Text style={styles.meta}>
                  {p.zone} · {p.city}
                </Text>
              </View>
              {p.onDuty && p.dutyEndsAt ? (
                <Note icon={Moon}>{t.pharmacy.until(formatTime(p.dutyEndsAt))}</Note>
              ) : null}
              {p.openingHours ? <Text style={styles.meta}>{p.openingHours}</Text> : null}
            </>
          ) : null}
          <Button
            label={t.prescription.new}
            variant="secondary"
            onPress={() =>
              router.push({ pathname: '/ordonnances/nouvelle', params: { pharmacyId: id } })
            }
            testID="pharmacy-send-prescription"
          />
          <Note icon={ShieldCheck}>{t.pharmacy.rules}</Note>
          <Text style={styles.title}>{t.pharmacy.shelf}</Text>
        </View>
      }
      ListEmptyComponent={<Empty message={t.pharmacy.products(0)} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: space.sm, backgroundColor: colors.background, flexGrow: 1 },
  header: { gap: space.sm, padding: space.xs, paddingBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  meta: { color: colors.muted, fontSize: font.small },
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
