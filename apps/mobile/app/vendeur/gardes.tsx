import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Moon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'Africa/Brazzaville',
});
const congoDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Pharmacie : ses gardes à venir, en déclarer une, en supprimer une. */
export default function DutiesScreen() {
  return (
    <RequireRole role="seller">
      <Duties />
    </RequireRole>
  );
}

function Duties() {
  const queryClient = useQueryClient();
  const days = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const d = new Date(Date.now() + i * 86_400_000);
        return { offset: i, date: congoDay(d), label: dayLabel.format(d) };
      }),
    [],
  );
  const [date, setDate] = useState(days[0]!.date);
  const [from, setFrom] = useState('19:00');
  const [to, setTo] = useState('08:00');
  const [note, setNote] = useState('');
  const list = useQuery({
    queryKey: ['pharmacy', 'duties'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/pharmacy/duties')).items,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['pharmacy'] });
  const declare = useMutation({
    mutationFn: async () => {
      const startsAt = new Date(`${date}T${from}:00+01:00`);
      let endsAt = new Date(`${date}T${to}:00+01:00`);
      if (endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 86_400_000);
      return unwrap(
        await api.POST('/v1/seller/pharmacy/duties', {
          body: {
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      );
    },
    onSuccess: () => {
      setNote('');
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.DELETE('/v1/seller/pharmacy/duties/{id}', { params: { path: { id } } })),
    onSuccess: refresh,
  });

  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const now = Date.now();
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Card>
        <Text style={styles.cardTitle}>{t.pharmacy.declare}</Text>
        <Eyebrow>{t.pharmacy.day}</Eyebrow>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {days.map((d) => (
            <Chip
              key={d.date}
              label={d.offset === 0 ? 'Ce soir' : d.label}
              selected={date === d.date}
              onPress={() => setDate(d.date)}
              testID={`duty-day-${d.offset}`}
            />
          ))}
        </ScrollView>
        <View style={styles.twoCols}>
          <View style={styles.flex}>
            <Field label={t.pharmacy.from} value={from} onChangeText={setFrom} testID="duty-from" />
          </View>
          <View style={styles.flex}>
            <Field label={t.pharmacy.to} value={to} onChangeText={setTo} testID="duty-to" />
          </View>
        </View>
        <Field
          label={t.pharmacy.note}
          value={note}
          onChangeText={setNote}
          placeholder={t.pharmacy.notePlaceholder}
          maxLength={200}
        />
        <ErrorText message={declare.error ? errorMessage(declare.error) : null} />
        <Button
          label={t.pharmacy.declare}
          onPress={() => declare.mutate()}
          disabled={!HHMM.test(from) || !HHMM.test(to)}
          loading={declare.isPending}
          testID="duty-declare"
        />
      </Card>

      <Eyebrow>{t.pharmacy.duties}</Eyebrow>
      <ErrorText message={remove.error ? errorMessage(remove.error) : null} />
      {list.data.length === 0 ? <Text style={styles.muted}>{t.pharmacy.noDuties}</Text> : null}
      {list.data.map((d) => {
        const current = Date.parse(d.startsAt) <= now;
        return (
          <Card key={d.id} highlight={current} testID="duty">
            <View style={styles.row}>
              <Moon color={current ? colors.brand : colors.muted} size={18} />
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>
                  {formatDateTime(d.startsAt)} → {formatDateTime(d.endsAt)}
                </Text>
                {d.note ? <Text style={styles.muted}>{d.note}</Text> : null}
              </View>
              {current ? <Badge label={t.pharmacy.now} tone="brand" /> : null}
              <Pressable
                onPress={() => remove.mutate(d.id)}
                accessibilityRole="button"
                hitSlop={8}
                testID="duty-remove"
              >
                <Text style={styles.link}>{t.pharmacy.remove}</Text>
              </Pressable>
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space.sm, paddingVertical: 2 },
  twoCols: { flexDirection: 'row', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  link: { color: colors.danger, fontWeight: '700', fontSize: font.small },
});
