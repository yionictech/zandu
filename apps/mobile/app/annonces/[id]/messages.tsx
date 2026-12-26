import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { SendHorizontal } from 'lucide-react-native';
import { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, errorMessage, unwrap } from '../../../src/api';
import { t } from '../../../src/i18n/fr';
import { colors, font, radius, space } from '../../../src/theme';
import { ErrorText } from '../../../src/ui/Form';
import { Failure, Loading } from '../../../src/ui/Layout';
import { listingPrice } from '../../../src/ui/ListingCard';
import { RequireSignIn } from '../../../src/ui/RequireRole';
import { Text, TextInput } from '../../../src/ui/Text';

const time = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Brazzaville',
});

/** Conversation d'une petite annonce : sans numéro de téléphone, de part et d'autre. */
export default function ListingMessagesScreen() {
  return (
    <RequireSignIn>
      <Conversation />
    </RequireSignIn>
  );
}

function Conversation() {
  const { id, buyerId } = useLocalSearchParams<{ id: string; buyerId?: string }>();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const key = ['listing-messages', id, buyerId ?? 'me'];
  const thread = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/listings/{id}/messages', {
          params: { path: { id }, query: buyerId ? { buyerId } : {} },
        }),
      ),
    refetchInterval: 8_000,
  });
  const send = useMutation({
    mutationFn: async (body: string) =>
      unwrap(
        await api.POST('/v1/listings/{id}/messages', {
          params: { path: { id } },
          body: { body, ...(buyerId ? { buyerId } : {}) },
        }),
      ),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ['listings', 'conversations'] });
    },
  });

  if (thread.isPending) return <Loading />;
  if (thread.isError)
    return <Failure message={errorMessage(thread.error)} onRetry={() => void thread.refetch()} />;
  const c = thread.data;
  const canWrite = c.listing.status === 'active' || !!buyerId;
  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen options={{ title: c.with.name }} />
      <Text style={styles.about} numberOfLines={1}>
        {t.listings.about(c.listing.title)} · {listingPrice(c.listing)}
      </Text>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={c.items}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          renderItem={({ item: m }) => (
            <View
              style={[styles.bubble, m.mine ? styles.mine : styles.theirs]}
              testID={m.mine ? 'listing-message-mine' : 'listing-message-theirs'}
            >
              <Text style={[styles.body, m.mine && styles.bodyMine]}>{m.body}</Text>
              <Text style={[styles.time, m.mine && styles.timeMine]}>
                {time.format(new Date(m.createdAt))}
              </Text>
            </View>
          )}
        />
        <ErrorText message={send.error ? errorMessage(send.error) : null} />
        {canWrite ? (
          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t.listings.placeholder}
              placeholderTextColor={colors.faint}
              style={styles.input}
              multiline
              maxLength={2000}
              accessibilityLabel={t.listings.placeholder}
              testID="listing-message-input"
            />
            <Pressable
              onPress={() => send.mutate(draft.trim())}
              disabled={!draft.trim() || send.isPending}
              accessibilityRole="button"
              accessibilityLabel={t.messages.send}
              style={[styles.send, (!draft.trim() || send.isPending) && styles.sendDisabled]}
              testID="listing-message-send"
            >
              <SendHorizontal color={colors.onBrand} size={20} strokeWidth={2} />
            </Pressable>
          </View>
        ) : (
          <Text style={styles.closed}>{t.listings.closedThread}</Text>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  about: {
    color: colors.muted,
    fontSize: font.small,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  list: { padding: space.md, gap: space.sm, flexGrow: 1 },
  bubble: { maxWidth: '82%', borderRadius: radius.lg, padding: space.sm + 2, gap: 2 },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.brand, borderBottomRightRadius: 4 },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderBottomLeftRadius: 4 },
  body: { color: colors.text, fontSize: font.body, lineHeight: 21 },
  bodyMine: { color: colors.onBrand },
  time: { color: colors.faint, fontSize: 11, alignSelf: 'flex-end' },
  timeMine: { color: colors.onBrand, opacity: 0.6 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    padding: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.bar,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontSize: font.body,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { opacity: 0.4 },
  closed: { color: colors.muted, textAlign: 'center', padding: space.md },
});
