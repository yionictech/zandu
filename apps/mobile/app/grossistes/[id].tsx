import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Truck } from 'lucide-react-native';
import { FlatList, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Note } from '../../src/ui/kit';
import { Empty, Failure, Loading } from '../../src/ui/Layout';
import { ProductTile } from '../../src/ui/ProductTile';
import { Text } from '../../src/ui/Text';

/** Un grossiste : ses produits au carton (minimum de cartons, livraison groupée). */
export default function WholesalerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const wholesalers = useQuery({
    queryKey: ['wholesalers'],
    queryFn: async () => unwrap(await api.GET('/v1/wholesalers')).items,
  });
  const shelf = useQuery({
    queryKey: ['products', 'wholesaler', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/products', { params: { query: { sellerId: id, limit: 50 } } }))
        .items,
  });
  const w = wholesalers.data?.find((x) => x.id === id);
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
          <Stack.Screen options={{ title: w?.shopName ?? t.wholesale.title }} />
          {w ? (
            <Text style={styles.meta}>
              {w.zone} · {w.city}
              {w.openingHours ? ` · ${w.openingHours}` : ''}
            </Text>
          ) : null}
          <Note icon={Truck}>{t.wholesale.rules}</Note>
          <Text style={styles.title}>{t.wholesale.shelf}</Text>
        </View>
      }
      ListEmptyComponent={<Empty message={t.wholesale.empty} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: space.sm, backgroundColor: colors.background, flexGrow: 1 },
  header: { gap: space.sm, padding: space.xs, paddingBottom: space.sm },
  meta: { color: colors.muted, fontSize: font.small },
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
