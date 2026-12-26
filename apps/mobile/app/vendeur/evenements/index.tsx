import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatDateTime } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { colors, font, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../../src/ui/Layout';
import { RequireRole } from '../../../src/ui/RequireRole';
import { Text } from '../../../src/ui/Text';

const CATEGORIES = ['concert', 'sport', 'spectacle', 'festival', 'conference', 'autre'] as const;
const CITIES = ['Pointe-Noire', 'Brazzaville'] as const;
const HOURS = [9, 12, 15, 16, 18, 19, 20, 21];
const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'Africa/Brazzaville',
});
/** Jour (0 = aujourd'hui) et heure de Brazzaville (UTC+1) → instant ISO. */
const startIso = (day: number, hour: number) => {
  const local = new Date(Date.now() + 3_600_000 + day * 86_400_000);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour - 1),
  ).toISOString();
};

/** Organisateur : ses événements (vendus, entrées) et la publication d'un événement. */
export default function OrganizerEventsScreen() {
  return (
    <RequireRole role="seller">
      <Events />
    </RequireRole>
  );
}

function Events() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ['events', 'mine'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/events')).items,
    refetchInterval: 30_000,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      {creating ? (
        <NewEvent onDone={() => setCreating(false)} />
      ) : (
        <Button label={t.events.create} onPress={() => setCreating(true)} testID="event-new" />
      )}
      <Eyebrow>{t.events.mine}</Eyebrow>
      {list.data.length === 0 ? <Empty message={t.events.noneMine} /> : null}
      {list.data.map((e) => (
        <Pressable
          key={e.id}
          onPress={() => router.push(`/vendeur/evenements/${e.id}`)}
          accessibilityRole="button"
          testID="organizer-event"
        >
          <Card highlight={e.status === 'scheduled'}>
            <View style={styles.between}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {e.title}
                </Text>
                <Text style={styles.muted}>
                  {formatDateTime(e.startsAt)} · {e.venue}
                </Text>
                <Text style={styles.muted}>
                  {t.events.sold(e.sold, e.capacity)} · {t.events.checkedIn(e.checkedIn)}
                </Text>
              </View>
              <Badge
                label={t.events.status[e.status]!}
                tone={e.status === 'cancelled' ? 'danger' : 'brand'}
              />
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

function NewEvent({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('concert');
  const [city, setCity] = useState<(typeof CITIES)[number]>('Pointe-Noire');
  const [venue, setVenue] = useState('');
  const [day, setDay] = useState(7);
  const [hour, setHour] = useState(19);
  const [tiers, setTiers] = useState([{ name: 'Standard', price: '5000', quota: '200' }]);
  const days = useMemo(
    () =>
      Array.from({ length: 30 }, (_, i) => ({
        i: i + 1,
        label: dayLabel.format(new Date(Date.now() + (i + 1) * 86_400_000)),
      })),
    [],
  );
  const validTiers = tiers.every(
    (x) => x.name.trim().length >= 2 && Number(x.price) >= 500 && Number(x.quota) >= 1,
  );
  const valid = title.trim().length >= 3 && venue.trim().length >= 3 && validTiers;
  const create = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/events', {
          body: {
            title: title.trim(),
            description: description.trim(),
            category,
            city,
            venue: venue.trim(),
            startsAt: startIso(day, hour),
            tiers: tiers.map((x) => ({
              name: x.name.trim(),
              price: Number(x.price),
              quota: Number(x.quota),
            })),
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      onDone();
    },
  });
  const setTier = (i: number, patch: Partial<(typeof tiers)[number]>) =>
    setTiers((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card>
      <Field label={t.events.name} value={title} onChangeText={setTitle} testID="event-title" />
      <Field
        label={t.events.description}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={2000}
      />
      <Text style={styles.label}>{t.events.category}</Text>
      <View style={styles.wrap}>
        {CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={t.events.categories[c]!}
            selected={category === c}
            onPress={() => setCategory(c)}
          />
        ))}
      </View>
      <Text style={styles.label}>{t.events.city}</Text>
      <View style={styles.wrap}>
        {CITIES.map((c) => (
          <Chip key={c} label={c} selected={city === c} onPress={() => setCity(c)} />
        ))}
      </View>
      <Field
        label={t.events.venue}
        value={venue}
        onChangeText={setVenue}
        placeholder={t.events.venuePlaceholder}
        testID="event-venue"
      />
      <Text style={styles.label}>{t.events.day}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.row}>
          {days.map((d) => (
            <Chip
              key={d.i}
              label={d.label}
              selected={day === d.i}
              onPress={() => setDay(d.i)}
              testID={`event-day-${d.i}`}
            />
          ))}
        </View>
      </ScrollView>
      <Text style={styles.label}>{t.events.hour}</Text>
      <View style={styles.wrap}>
        {HOURS.map((h) => (
          <Chip key={h} label={`${h} h`} selected={hour === h} onPress={() => setHour(h)} />
        ))}
      </View>
      <Text style={styles.label}>{t.events.tiers}</Text>
      {tiers.map((x, i) => (
        <View key={i} style={styles.tier}>
          <Field
            label={t.events.tierName}
            value={x.name}
            onChangeText={(v) => setTier(i, { name: v })}
            testID={`event-tier-name-${i}`}
          />
          <View style={styles.row}>
            <View style={styles.flex}>
              <Field
                label={t.events.tierPrice}
                value={x.price}
                onChangeText={(v) => setTier(i, { price: v.replace(/\D/g, '') })}
                keyboardType="number-pad"
                testID={`event-tier-price-${i}`}
              />
            </View>
            <View style={styles.flex}>
              <Field
                label={t.events.tierQuota}
                value={x.quota}
                onChangeText={(v) => setTier(i, { quota: v.replace(/\D/g, '') })}
                keyboardType="number-pad"
                testID={`event-tier-quota-${i}`}
              />
            </View>
          </View>
        </View>
      ))}
      {tiers.length < 4 ? (
        <Button
          label={t.events.addTier}
          variant="secondary"
          onPress={() => setTiers((l) => [...l, { name: '', price: '', quota: '' }])}
          testID="event-add-tier"
        />
      ) : null}
      <ErrorText message={create.error ? errorMessage(create.error) : null} />
      <Button
        label={t.events.publish}
        onPress={() => create.mutate()}
        disabled={!valid}
        loading={create.isPending}
        testID="event-publish"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flex: { flex: 1, gap: 4 },
  tier: { gap: 4, paddingVertical: 4 },
  label: { color: colors.muted, fontSize: font.small, fontWeight: '600' },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
