import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, Circle } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { t } from '../../../src/i18n/fr';
import { useSession } from '../../../src/session';
import { colors, font, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../../src/ui/kit';
import { Failure, Loading, Screen } from '../../../src/ui/Layout';
import { Text } from '../../../src/ui/Text';

type PatchBody = {
  piecesDone?: string[];
  appointmentAt?: string | null;
  place?: string;
  notes?: string;
  status?: 'open' | 'done';
};
type Dossier = Awaited<ReturnType<typeof load>>[number];
const load = async () => unwrap(await api.GET('/v1/me/procedures')).items;

/** Heure de Brazzaville (UTC+1) ↔ date ISO. */
const local = (iso: string | null) => {
  if (!iso) return { date: '', time: '' };
  const d = new Date(Date.parse(iso) + 3_600_000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
};
const toIso = (date: string, time: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const at = new Date(`${date}T${time}:00+01:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
};

/** Mon dossier : pièces cochées, rendez-vous au guichet (rappel la veille), notes. */
export default function DossierScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ready, user } = useSession();
  const list = useQuery({ queryKey: ['procedures', 'mine'], enabled: !!user, queryFn: load });
  if (!ready) return <Loading />;
  if (!user)
    return (
      <Redirect href={{ pathname: '/connexion', params: { next: `/demarches/dossier/${id}` } }} />
    );
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const d = list.data.find((x) => x.id === id);
  if (!d) return <Failure message={t.procedures.title} onRetry={() => void list.refetch()} />;
  return <Form key={d.id} dossier={d} />;
}

function Form({ dossier: d }: { dossier: Dossier }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const start = local(d.appointmentAt);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time || '09:00');
  const [place, setPlace] = useState(d.place);
  const [notes, setNotes] = useState(d.notes);
  const [saved, setSaved] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['procedures', 'mine'] });
  const patch = useMutation({
    mutationFn: async (body: PatchBody) =>
      unwrap(await api.PATCH('/v1/me/procedures/{id}', { params: { path: { id: d.id } }, body })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: async () =>
      unwrap(await api.DELETE('/v1/me/procedures/{id}', { params: { path: { id: d.id } } })),
    onSuccess: () => {
      refresh();
      router.replace('/demarches');
    },
  });
  const toggle = (piece: string) =>
    patch.mutate({
      piecesDone: d.piecesDone.includes(piece)
        ? d.piecesDone.filter((x) => x !== piece)
        : [...d.piecesDone, piece],
    });
  const save = () => {
    setLocalError(null);
    const at = date.trim() ? toIso(date.trim(), time.trim()) : null;
    if (date.trim() && !at) return setLocalError(t.procedures.badDate);
    patch.mutate(
      { appointmentAt: at, place: place.trim(), notes: notes.trim() },
      { onSuccess: () => setSaved(true) },
    );
  };
  return (
    <Screen
      footer={
        <>
          <ErrorText message={localError ?? (patch.error ? errorMessage(patch.error) : null)} />
          <Button
            label={t.procedures.save}
            onPress={save}
            loading={patch.isPending}
            testID="dossier-save"
          />
        </>
      }
    >
      <View style={styles.between}>
        <Text style={styles.headline}>{d.procedure.title}</Text>
        <Badge
          label={
            d.status === 'done'
              ? t.procedures.done
              : d.ready
                ? t.procedures.ready
                : t.procedures.piecesCount(d.piecesDone.length, d.procedure.pieces.length)
          }
          tone={d.status === 'done' || d.ready ? 'brand' : 'waiting'}
        />
      </View>
      <Text style={styles.muted}>{d.procedure.office}</Text>
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.procedures.saved}
        </Note>
      ) : null}
      <Card>
        <Eyebrow>{t.procedures.pieces}</Eyebrow>
        {d.procedure.pieces.map((p, i) => {
          const done = d.piecesDone.includes(p);
          return (
            <Pressable
              key={p}
              onPress={() => toggle(p)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done }}
              style={styles.inline}
              testID={`dossier-piece-${i}`}
            >
              {done ? (
                <CheckCircle2 color={colors.brand} size={20} />
              ) : (
                <Circle color={colors.muted} size={20} />
              )}
              <Text style={done ? styles.done : styles.body}>{p}</Text>
            </Pressable>
          );
        })}
      </Card>
      <Eyebrow>{t.procedures.appointment}</Eyebrow>
      <View style={styles.pair}>
        <View style={styles.flex}>
          <Field
            label={t.procedures.date}
            value={date}
            onChangeText={setDate}
            placeholder="2027-01-15"
            testID="dossier-date"
          />
        </View>
        <View style={styles.flex}>
          <Field
            label={t.procedures.time}
            value={time}
            onChangeText={setTime}
            testID="dossier-time"
          />
        </View>
      </View>
      <Field
        label={t.procedures.place}
        value={place}
        onChangeText={setPlace}
        maxLength={200}
        testID="dossier-place"
      />
      <Field
        label={t.procedures.notes}
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={1000}
      />
      <Button
        label={d.status === 'done' ? t.procedures.reopen : t.procedures.finish}
        variant="secondary"
        onPress={() => patch.mutate({ status: d.status === 'done' ? 'open' : 'done' })}
        testID="dossier-finish"
      />
      <Button
        label={t.procedures.remove}
        variant="ghost"
        onPress={() => remove.mutate()}
        loading={remove.isPending}
        testID="dossier-remove"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  headline: { color: colors.text, fontWeight: '800', fontSize: font.title, flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 },
  pair: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
  body: { color: colors.text, fontSize: font.body, flexShrink: 1 },
  done: {
    color: colors.muted,
    fontSize: font.body,
    flexShrink: 1,
    textDecorationLine: 'line-through',
  },
  muted: { color: colors.muted, fontSize: font.small },
});
