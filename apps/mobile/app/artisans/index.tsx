import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, ClipboardList, Star, Wrench } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, radius, space } from '../../src/theme';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

/** Artisans à domicile de la ville : plombiers, électriciens, coiffure, ménage… */
export default function ArtisansScreen() {
  const router = useRouter();
  const [city] = useCity();
  const list = useQuery({
    queryKey: ['artisans', city],
    queryFn: async () =>
      unwrap(await api.GET('/v1/artisans', { params: { query: { city } } })).items,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.intro}>{t.booking.intro}</Text>
      <Pressable
        onPress={() => router.push('/devis')}
        accessibilityRole="button"
        testID="my-bookings"
      >
        <Card>
          <View style={styles.row}>
            <ClipboardList color={colors.brand} size={20} />
            <View style={styles.flex}>
              <Text style={styles.name}>{t.booking.myRequests}</Text>
              <Text style={styles.meta}>{t.booking.myRequestsHint}</Text>
            </View>
            <ChevronRight color={colors.muted} size={18} />
          </View>
        </Card>
      </Pressable>
      {list.data.length === 0 ? <Empty message={t.booking.empty} /> : null}
      {list.data.map((a) => (
        <Pressable
          key={a.id}
          onPress={() => router.push(`/artisans/${a.id}`)}
          style={styles.card}
          accessibilityRole="button"
          accessibilityLabel={a.shopName}
          testID={`artisan-${a.slug}`}
        >
          {a.coverImage ? (
            <ProductImage uri={a.coverImage} title={a.shopName} style={styles.cover} />
          ) : (
            <View style={[styles.cover, styles.coverEmpty]}>
              <Wrench color={colors.muted} size={28} />
            </View>
          )}
          <View style={styles.body}>
            <View style={styles.row}>
              <Text style={[styles.name, styles.flex]} numberOfLines={2}>
                {a.shopName}
              </Text>
              {a.verified ? <Badge label={t.trust.verified} tone="brand" /> : null}
            </View>
            <Text style={styles.meta} numberOfLines={2}>
              {a.prestations.join(' · ')}
            </Text>
            <View style={styles.row}>
              <Star
                color={colors.brand}
                fill={a.ratingAvg ? colors.brand : 'transparent'}
                size={14}
              />
              <Text style={styles.meta}>
                {a.ratingAvg
                  ? t.booking.rating(a.ratingAvg.toFixed(1).replace('.', ','), a.ratingCount)
                  : t.booking.noRating}{' '}
                · {a.zone}
              </Text>
            </View>
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
  card: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cover: { width: 88, height: 88, borderRadius: radius.md },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  body: { flex: 1, gap: 4, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1 },
  name: { color: colors.text, fontWeight: '800', fontSize: font.body },
  meta: { color: colors.muted, fontSize: 12 },
});
