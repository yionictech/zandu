import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, MessagesSquare } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, Field } from '../../src/ui/Form';
import { Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ListingCard, type Listing } from '../../src/ui/ListingCard';
import { Text } from '../../src/ui/Text';

const KINDS: Array<Listing['kind']> = ['job', 'housing', 'vehicle', 'item'];

/** Petites annonces de la ville : par genre, avec recherche. */
export default function ListingsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const [kind, setKind] = useState<Listing['kind'] | null>(null);
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['listings', city, kind, q.trim()],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/listings', {
          params: {
            query: { city, ...(kind ? { kind } : {}), ...(q.trim() ? { q: q.trim() } : {}) },
          },
        }),
      ).items,
    placeholderData: (previous) => previous,
  });
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      footer={
        <Button
          label={t.listings.publish}
          onPress={() => router.push('/annonces/nouvelle')}
          testID="listing-publish"
        />
      }
    >
      <Text style={styles.intro}>{t.listings.intro}</Text>
      <Pressable
        onPress={() => router.push('/annonces/mes-annonces')}
        accessibilityRole="button"
        testID="my-listings"
      >
        <Card>
          <View style={styles.row}>
            <MessagesSquare color={colors.brand} size={20} />
            <Text style={[styles.cardTitle, styles.flex]}>{t.listings.mine}</Text>
            <ChevronRight color={colors.muted} size={18} />
          </View>
        </Card>
      </Pressable>
      <Field
        label={t.listings.search}
        value={q}
        onChangeText={setQ}
        placeholder={t.listings.search}
        testID="listing-search"
      />
      <View style={styles.wrap}>
        <Chip label={t.listings.all} selected={!kind} onPress={() => setKind(null)} />
        {KINDS.map((k) => (
          <Chip
            key={k}
            label={t.listings.kinds[k]}
            selected={kind === k}
            onPress={() => setKind(k)}
            testID={`listing-kind-${k}`}
          />
        ))}
      </View>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.listings.empty} />
      ) : (
        list.data.map((l) => <ListingCard key={l.id} listing={l} />)
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
});
