import { useQuery } from '@tanstack/react-query';
import { lessonStart, weekday } from '@zandu/domain';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { BadgeCheck, ShieldCheck } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const PACKS = [1, 4, 8] as const;

/** Un cours : le professeur, ses créneaux, le choix de la première séance et du forfait. */
export default function CourseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [choice, setChoice] = useState<{ date: string; time: string } | null>(null);
  const [pack, setPack] = useState<(typeof PACKS)[number]>(4);
  const [student, setStudent] = useState('');
  const [landmark, setLandmark] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const course = useQuery({
    queryKey: ['lessons', 'one', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/lessons/courses/{id}', { params: { path: { id } } })),
  });
  // Les créneaux des trois prochaines semaines (au moins 1 h à l'avance).
  const options = useMemo(() => {
    if (!course.data) return [];
    const taken = new Set(course.data.taken.map((s) => Date.parse(s)));
    const soon = Date.now() + 3_600_000;
    return Array.from({ length: 21 }, (_, i) => dayFromToday(i)).flatMap((date) =>
      course.data.slots
        .filter((s) => s.day === weekday(date))
        .map((s) => {
          const at = lessonStart(date, s.time).getTime();
          return { date, time: s.time, free: at > soon && !taken.has(at), past: at <= soon };
        })
        .filter((o) => !o.past),
    );
  }, [course.data]);

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/cours/${id}` } }} />;
  if (course.isPending) return <Loading />;
  if (course.isError)
    return <Failure message={errorMessage(course.error)} onRetry={() => void course.refetch()} />;
  const c = course.data;
  const total = c.price * pack;
  const home = c.mode === 'home';
  const ok = !!choice && student.trim().length >= 2 && (!home || landmark.trim().length >= 3);

  const submit = async () => {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/lessons/courses/{id}/bookings', {
          params: { path: { id } },
          body: {
            date: choice.date,
            time: choice.time,
            sessions: pack,
            student: student.trim(),
            ...(home ? { landmark: landmark.trim() } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      );
      router.replace(`/paiement/${created.checkoutId}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <>
          <View style={styles.totalRow}>
            <Text style={styles.muted}>{t.lessons.packs[pack]}</Text>
            <Text style={styles.total} testID="lesson-total">
              {formatXaf(total)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={t.lessons.pay(formatXaf(total))}
            onPress={() => void submit()}
            disabled={!ok}
            loading={busy}
            testID="lesson-pay"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: c.title }} />
      <View style={styles.wrap}>
        <Badge label={t.lessons.subject[c.subject]!} tone="brand" />
        <Badge label={t.lessons.level[c.level]!} tone="neutral" />
        <Badge label={t.lessons.mode[c.mode]!} tone="neutral" />
      </View>
      <Text style={styles.title}>{c.title}</Text>
      <Text style={styles.price}>{t.lessons.perSession(formatXaf(c.price), c.minutes)}</Text>
      {c.description ? <Text style={styles.body}>{c.description}</Text> : null}
      <Card>
        <View style={styles.line}>
          {c.verified ? <BadgeCheck color={colors.brand} size={16} /> : null}
          <Text style={styles.cardTitle}>{c.tutor}</Text>
        </View>
        <Text style={styles.body}>{c.bio}</Text>
        {c.areas ? <Text style={styles.muted}>{t.lessons.areas(c.areas)}</Text> : null}
      </Card>
      <Eyebrow>{t.lessons.pickDate}</Eyebrow>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          {options.map((o, i) => (
            <Chip
              key={`${o.date}-${o.time}`}
              label={`${formatDay(o.date)} ${o.time}${o.free ? '' : ` (${t.lessons.taken})`}`}
              selected={choice?.date === o.date && choice.time === o.time}
              onPress={() => (o.free ? setChoice({ date: o.date, time: o.time }) : undefined)}
              testID={o.free ? `lesson-slot-${i}` : undefined}
            />
          ))}
        </View>
      </ScrollView>
      <Eyebrow>{t.lessons.pack}</Eyebrow>
      <View style={styles.wrap}>
        {PACKS.map((p) => (
          <Chip
            key={p}
            label={`${t.lessons.packs[p]} · ${formatXaf(c.price * p)}`}
            selected={pack === p}
            onPress={() => setPack(p)}
            testID={`lesson-pack-${p}`}
          />
        ))}
      </View>
      <Text style={styles.muted}>{t.lessons.packHint}</Text>
      <Field
        label={t.lessons.student}
        value={student}
        onChangeText={setStudent}
        maxLength={80}
        testID="lesson-student"
      />
      {home ? (
        <Field
          label={t.lessons.landmark}
          value={landmark}
          onChangeText={setLandmark}
          maxLength={200}
          testID="lesson-landmark"
        />
      ) : null}
      <Field
        label={t.lessons.note}
        value={note}
        onChangeText={setNote}
        maxLength={300}
        testID="lesson-note"
      />
      <Note icon={ShieldCheck}>{t.lessons.rules}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chips: { flexDirection: 'row', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
