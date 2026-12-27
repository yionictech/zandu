import type { SellerTutoring } from '@zandu/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LESSONS } from '@zandu/domain';
import { CheckCircle2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

const digits = (v: string) => v.replace(/\D/g, '');
const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Professeur : séances (à marquer faites en tête), cours, présentation. */
export default function TutorScreen() {
  return (
    <RequireRole role="seller">
      <Tutor />
    </RequireRole>
  );
}

function Tutor() {
  const queryClient = useQueryClient();
  const tutoring = useQuery({
    queryKey: ['seller', 'tutoring'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/tutoring')),
  });
  const lessons = useQuery({
    queryKey: ['seller', 'lessons'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/lessons')).items,
    refetchInterval: 30_000,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller', 'lessons'] });
  const done = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST('/v1/seller/lessons/{id}/done', { params: { path: { id } } })),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: async (id: string) =>
      unwrap(
        await api.POST('/v1/seller/lessons/{id}/cancel', {
          params: { path: { id } },
          body: { reason: t.lessons.tutorCancelReason },
        }),
      ),
    onSuccess: refresh,
  });
  if (tutoring.isPending || lessons.isPending) return <Loading />;
  if (tutoring.isError)
    return (
      <Failure message={errorMessage(tutoring.error)} onRetry={() => void tutoring.refetch()} />
    );
  if (lessons.isError)
    return <Failure message={errorMessage(lessons.error)} onRetry={() => void lessons.refetch()} />;
  const now = Date.now();
  const open = lessons.data.filter((l) => l.status === 'preparing');
  const failure = done.error ?? cancel.error;
  return (
    <Screen
      refreshing={lessons.isRefetching}
      onRefresh={() => {
        void lessons.refetch();
        void tutoring.refetch();
      }}
    >
      <Eyebrow>{t.lessons.upcoming}</Eyebrow>
      {open.length === 0 ? <Empty message={t.lessons.noSessions} /> : null}
      <ErrorText message={failure ? errorMessage(failure) : null} />
      {open.map((l) => {
        const end = Date.parse(l.startsAt) + l.minutes * 60_000;
        const finished = end <= now;
        return (
          <Card key={l.orderId} highlight={finished} testID="tutor-lesson">
            {finished ? <Badge label={t.lessons.toMark} tone="brand" /> : null}
            <Text style={styles.cardTitle}>
              {l.student} · {l.title}
            </Text>
            <Text style={styles.muted}>
              {formatDateTime(l.startsAt)} · {t.lessons.minutes(l.minutes)} ·{' '}
              {t.lessons.session(l.session, l.sessions)}
            </Text>
            <Text style={styles.muted}>
              {t.lessons.mode[l.mode]} · {l.place}
            </Text>
            <Text style={styles.muted}>
              {l.parent} · {formatXaf(l.amount)}
            </Text>
            {l.note ? <Text style={styles.muted}>{l.note}</Text> : null}
            {finished ? (
              <>
                <Button
                  label={t.lessons.markDone}
                  onPress={() => done.mutate(l.orderId)}
                  loading={done.isPending && done.variables === l.orderId}
                  testID="tutor-done"
                />
                <Text style={styles.muted}>{t.lessons.doneHint}</Text>
              </>
            ) : Date.parse(l.startsAt) > now ? (
              <Button
                label={t.lessons.tutorCancel}
                variant="ghost"
                onPress={() => cancel.mutate(l.orderId)}
                loading={cancel.isPending && cancel.variables === l.orderId}
                testID="tutor-cancel"
              />
            ) : null}
          </Card>
        );
      })}

      <Eyebrow>{t.lessons.courses}</Eyebrow>
      {tutoring.data.profile ? (
        <Courses courses={tutoring.data.courses} />
      ) : (
        <Note icon={CheckCircle2}>{t.lessons.profileHint}</Note>
      )}
      <Profile profile={tutoring.data.profile} />
    </Screen>
  );
}

function Courses({ courses }: { courses: SellerTutoring['courses'] }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState<(typeof LESSONS.subjects)[number]>('maths');
  const [level, setLevel] = useState<(typeof LESSONS.levels)[number]>('college');
  const [mode, setMode] = useState<(typeof LESSONS.modes)[number]>('home');
  const [minutes, setMinutes] = useState<60 | 90 | 120>(60);
  const [price, setPrice] = useState('');
  const [day, setDay] = useState<number>(3);
  const [time, setTime] = useState('17:00');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller', 'tutoring'] });
  const add = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/tutoring/courses', {
          body: {
            title: title.trim(),
            subject,
            level,
            mode,
            minutes,
            price: Number(price),
            slots: [{ day, time }],
          },
        }),
      ),
    onSuccess: () => {
      setAdding(false);
      setTitle('');
      setPrice('');
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: async (c: { id: string; active: boolean }) =>
      unwrap(
        await api.PATCH('/v1/seller/tutoring/courses/{id}', {
          params: { path: { id: c.id } },
          body: { active: !c.active },
        }),
      ),
    onSuccess: refresh,
  });
  const chips = <T extends string | number>(
    values: readonly T[],
    value: T,
    set: (v: T) => void,
    label: (v: T) => string,
  ) => (
    <View style={styles.wrap}>
      {values.map((v) => (
        <Chip key={String(v)} label={label(v)} selected={value === v} onPress={() => set(v)} />
      ))}
    </View>
  );
  return (
    <>
      {courses.length === 0 ? <Text style={styles.muted}>{t.lessons.noCourses}</Text> : null}
      {courses.map((c) => (
        <Card key={c.id} testID="tutor-course">
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, !c.active && styles.off]}>{c.title}</Text>
              <Text style={styles.muted}>
                {t.lessons.perSession(formatXaf(c.price), c.minutes)} · {t.lessons.mode[c.mode]}
              </Text>
              <Text style={styles.muted}>
                {c.slots.map((s) => t.lessons.slot(t.lessons.weekday[s.day]!, s.time)).join(', ')}
              </Text>
            </View>
            <Button
              label={c.active ? t.lessons.withdraw : t.lessons.restore}
              variant="ghost"
              onPress={() => toggle.mutate(c)}
              loading={toggle.isPending && toggle.variables?.id === c.id}
            />
          </View>
        </Card>
      ))}
      {adding ? (
        <Card>
          <Field
            label={t.lessons.courseTitle}
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            testID="course-title"
          />
          {chips(LESSONS.subjects, subject, setSubject, (v) => t.lessons.subject[v]!)}
          {chips(LESSONS.levels, level, setLevel, (v) => t.lessons.level[v]!)}
          {chips(LESSONS.modes, mode, setMode, (v) => t.lessons.mode[v]!)}
          <Eyebrow>{t.lessons.duration}</Eyebrow>
          {chips([60, 90, 120] as const, minutes, setMinutes, (v) => t.lessons.minutes(v))}
          <Field
            label={t.lessons.coursePrice}
            value={price}
            onChangeText={(v) => setPrice(digits(v))}
            keyboardType="number-pad"
            testID="course-price"
          />
          <Eyebrow>{t.lessons.slots}</Eyebrow>
          {chips(DAYS, day, setDay, (v) => t.lessons.weekday[v]!)}
          <Field
            label={t.lessons.time}
            value={time}
            onChangeText={setTime}
            maxLength={5}
            testID="course-time"
          />
          <ErrorText message={add.error ? errorMessage(add.error) : null} />
          <Button
            label={t.lessons.addCourse}
            onPress={() => add.mutate()}
            disabled={
              title.trim().length < 3 ||
              Number(price) < LESSONS.minPrice ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
            }
            loading={add.isPending}
            testID="course-add"
          />
        </Card>
      ) : (
        <Button
          label={t.lessons.addCourse}
          variant="secondary"
          onPress={() => setAdding(true)}
          testID="course-new"
        />
      )}
    </>
  );
}

function Profile({ profile }: { profile: SellerTutoring['profile'] }) {
  const queryClient = useQueryClient();
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [areas, setAreas] = useState(profile?.areas ?? '');
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [bio, areas]);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/seller/tutoring', { body: { bio: bio.trim(), areas: areas.trim() } }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['seller', 'tutoring'] });
      setSaved(true);
    },
  });
  return (
    <Card>
      <Eyebrow>{t.lessons.profile}</Eyebrow>
      <Field
        label={t.lessons.bio}
        value={bio}
        onChangeText={setBio}
        multiline
        maxLength={2000}
        testID="tutor-bio"
      />
      <Field label={t.lessons.areasLabel} value={areas} onChangeText={setAreas} maxLength={300} />
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.lessons.saved}
        </Note>
      ) : null}
      <Button
        label={t.lessons.save}
        onPress={() => save.mutate()}
        disabled={bio.trim().length < 10}
        loading={save.isPending}
        testID="tutor-save"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flex: { flex: 1, gap: 4, alignItems: 'flex-start' },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  off: { color: colors.muted, textDecorationLine: 'line-through' },
  muted: { color: colors.muted, fontSize: font.small },
});
