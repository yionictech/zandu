import { useRouter } from 'expo-router';
import { Briefcase, Car, Home, Tag, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import type { components } from '@zandu/api-client';
import { formatXaf } from '../format';
import { t } from '../i18n/fr';
import { colors, font, radius, space } from '../theme';
import { Badge } from './kit';
import { ProductImage } from './ProductImage';
import { Text } from './Text';

export type Listing = components['schemas']['Listing'];

export const KIND_ICON: Record<Listing['kind'], LucideIcon> = {
  job: Briefcase,
  housing: Home,
  vehicle: Car,
  item: Tag,
};

export const listingPrice = (l: Pick<Listing, 'price' | 'pricePeriod'>) =>
  l.price ? t.listings.price(formatXaf(l.price), l.pricePeriod === 'month') : t.listings.negotiable;

/** Une petite annonce dans une liste : photo (ou icône du genre), titre, prix, quartier. */
export function ListingCard({ listing: l, status }: { listing: Listing; status?: boolean }) {
  const router = useRouter();
  const Icon = KIND_ICON[l.kind];
  return (
    <Pressable
      onPress={() => router.push(`/annonces/${l.id}`)}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={l.title}
      testID={`listing-${l.id}`}
    >
      {l.photos[0] ? (
        <ProductImage uri={l.photos[0]} title={l.title} style={styles.cover} />
      ) : (
        <View style={[styles.cover, styles.coverEmpty]}>
          <Icon color={colors.muted} size={28} />
        </View>
      )}
      <View style={styles.body}>
        <View style={styles.row}>
          <Text style={styles.kind}>{t.listings.kinds[l.kind].toUpperCase()}</Text>
          {status && l.status !== 'active' ? (
            <Badge label={t.listings.status[l.status]} tone="neutral" />
          ) : null}
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {l.title}
        </Text>
        <Text style={styles.price}>{listingPrice(l)}</Text>
        <Text style={styles.meta} numberOfLines={1}>
          {l.zone} · {l.city}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cover: { width: 96, height: 96, borderRadius: radius.md },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  body: { flex: 1, gap: 3, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  kind: { color: colors.brand, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.text, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 12 },
});
