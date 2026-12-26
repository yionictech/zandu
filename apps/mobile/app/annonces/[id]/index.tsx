import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Flag, MapPin, ShieldAlert } from 'lucide-react-native';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatDate } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { useSession } from '../../../src/session';
import { colors, font, radius, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { ErrorText } from '../../../src/ui/Form';
import { Badge, Card, Note } from '../../../src/ui/kit';
import { Failure, Loading, Screen } from '../../../src/ui/Layout';
import { listingPrice } from '../../../src/ui/ListingCard';
import { ProductImage } from '../../../src/ui/ProductImage';
import { Text } from '../../../src/ui/Text';

/** Une petite annonce : photos, prix, description ; écrire à l'annonceur ou la signaler. */
export default function ListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const { user } = useSession();
  const listing = useQuery({
    queryKey: ['listing', id],
    queryFn: async () => unwrap(await api.GET('/v1/listings/{id}', { params: { path: { id } } })),
  });
  const mine = useQuery({
    queryKey: ['listings', 'mine'],
    queryFn: async () => unwrap(await api.GET('/v1/me/listings')).items,
    enabled: !!user,
  });
  const report = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/listings/{id}/report', {
          params: { path: { id } },
          body: { reason: t.listings.reportReason },
        }),
      ),
  });
  const close = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/listings/{id}/close', {
          params: { path: { id } },
          body: { reason: 'done' },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['listing'] }),
  });

  const renew = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/v1/listings/{id}/renew', { params: { path: { id } } })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['listing'] }),
  });

  if (listing.isPending) return <Loading />;
  if (listing.isError)
    return <Failure message={errorMessage(listing.error)} onRetry={() => void listing.refetch()} />;
  const l = listing.data;
  const isMine = !!mine.data?.some((x) => x.id === l.id);
  const imageWidth = Math.min(width, 640) - space.md * 2;
  const write = () =>
    user
      ? router.push(`/annonces/${l.id}/messages`)
      : router.push({ pathname: '/connexion', params: { next: `/annonces/${l.id}/messages` } });

  return (
    <Screen
      footer={
        isMine ? (
          l.status === 'active' ? (
            <Button
              label={t.listings.close}
              variant="secondary"
              onPress={() => close.mutate()}
              loading={close.isPending}
              testID="listing-close"
            />
          ) : l.status === 'closed' ? (
            <Button
              label={t.listings.renew}
              variant="secondary"
              onPress={() => renew.mutate()}
              loading={renew.isPending}
              testID="listing-renew"
            />
          ) : undefined
        ) : l.status === 'active' ? (
          <Button label={t.listings.write} onPress={write} testID="listing-write" />
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: t.listings.kinds[l.kind] }} />
      {l.photos.length ? (
        <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
          {l.photos.map((uri) => (
            <ProductImage
              key={uri}
              uri={uri}
              title={l.title}
              style={[styles.photo, { width: imageWidth, height: imageWidth * 0.75 }]}
            />
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.head}>
        {l.status !== 'active' ? (
          <Badge label={t.listings.status[l.status]} tone="neutral" />
        ) : null}
        <Text style={styles.title} testID="listing-title">
          {l.title}
        </Text>
        <Text style={styles.price}>{listingPrice(l)}</Text>
        <View style={styles.row}>
          <MapPin color={colors.muted} size={14} />
          <Text style={styles.muted}>
            {t.listings.by(l.owner.name, `${l.zone}, ${l.city}`)} · {formatDate(l.createdAt)}
          </Text>
        </View>
      </View>
      <Card>
        <Text style={styles.body}>{l.description}</Text>
      </Card>
      <Note icon={ShieldAlert} tone="waiting">
        {t.listings.safety}
      </Note>
      {!isMine && user ? (
        report.isSuccess ? (
          <Note icon={Flag}>{t.listings.reported}</Note>
        ) : (
          <>
            <ErrorText message={report.error ? errorMessage(report.error) : null} />
            <Button
              label={t.listings.report}
              variant="ghost"
              onPress={() => report.mutate()}
              loading={report.isPending}
              testID="listing-report"
            />
          </>
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { borderRadius: radius.lg, marginRight: space.sm },
  head: { gap: 6 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.headline },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.title },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  muted: { color: colors.muted, fontSize: font.small },
  body: { color: colors.text, lineHeight: 22 },
});
