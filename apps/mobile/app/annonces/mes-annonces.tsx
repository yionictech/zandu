import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDate, formatDateTime } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText } from '../../src/ui/Form';
import { Card, Eyebrow } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { ListingCard } from '../../src/ui/ListingCard';
import { RequireSignIn } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

/** Mes annonces (fermer, remettre en ligne) et mes conversations d'annonces. */
export default function MyListingsScreen() {
  return (
    <RequireSignIn>
      <MyListings />
    </RequireSignIn>
  );
}

function MyListings() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const mine = useQuery({
    queryKey: ['listings', 'mine'],
    queryFn: async () => unwrap(await api.GET('/v1/me/listings')).items,
  });
  const conversations = useQuery({
    queryKey: ['listings', 'conversations'],
    queryFn: async () => unwrap(await api.GET('/v1/me/listing-conversations')).items,
    refetchInterval: 20_000,
  });
  const renew = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/listings/{id}/renew', { params: { path: { id } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['listings'] }),
  });

  if (mine.isPending || conversations.isPending) return <Loading />;
  if (mine.isError)
    return <Failure message={errorMessage(mine.error)} onRetry={() => void mine.refetch()} />;
  return (
    <Screen
      refreshing={mine.isRefetching}
      onRefresh={() => {
        void mine.refetch();
        void conversations.refetch();
      }}
    >
      <Eyebrow>{t.listings.conversations}</Eyebrow>
      {conversations.data?.length ? (
        conversations.data.map((c) => (
          <Pressable
            key={`${c.listingId}:${c.buyerId}`}
            onPress={() =>
              router.push({
                pathname: '/annonces/[id]/messages',
                params: { id: c.listingId, ...(c.asOwner ? { buyerId: c.buyerId } : {}) },
              })
            }
            accessibilityRole="button"
            testID="listing-conversation"
          >
            <Card>
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.title} numberOfLines={1}>
                    {c.withName} · {c.title}
                  </Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    {c.lastMessage}
                  </Text>
                  <Text style={styles.faint}>{formatDateTime(c.lastAt)}</Text>
                </View>
                <ChevronRight color={colors.muted} size={18} />
              </View>
            </Card>
          </Pressable>
        ))
      ) : (
        <Text style={styles.muted}>{t.listings.noConversations}</Text>
      )}

      <Eyebrow>{t.listings.myListings}</Eyebrow>
      <ErrorText message={renew.error ? errorMessage(renew.error) : null} />
      {mine.data.length === 0 ? <Empty message={t.listings.noListings} /> : null}
      {mine.data.map((l) => (
        <View key={l.id} style={styles.item}>
          <ListingCard listing={l} status />
          {l.status === 'active' ? (
            <Text style={styles.faint}>{t.listings.until(formatDate(l.expiresAt))}</Text>
          ) : l.status === 'closed' ? (
            <Button
              label={t.listings.renew}
              variant="ghost"
              onPress={() => renew.mutate(l.id)}
              loading={renew.isPending && renew.variables === l.id}
            />
          ) : null}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  item: { gap: 4 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  faint: { color: colors.faint, fontSize: 12 },
});
