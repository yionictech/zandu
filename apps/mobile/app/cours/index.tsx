import { useQuery } from '@tanstack/react-query';
import { LESSONS } from '@zandu/domain';
import { useRouter } from 'expo-router';
import { BadgeCheck, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

type Subject = (typeof LESSONS.subjects)[number];
type Level = (typeof LESSONS.levels)[number];
type Mode = (typeof LESSONS.modes)[number];

/** Cours et soutien scolaire : professeurs par matière, niveau et lieu. */
export default function LessonsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const [subject, setSubject] = useState<Subject | null>(null);
  const [level, setLevel] = useState<Level | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const list = useQuery({
    queryKey: ['lessons', city, subject, level, mode],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/lessons/courses', {
          params: {
            query: {
              city,
              ...(subject ? { subject } : {}),
              ...(level ? { level } : {}),
              ...(mode ? { mode } : {}),
            },
          },
        }),
      ).items,
  });
  const row = <T extends string>(
    values: readonly T[],
    value: T | null,
    set: (v: T | null) => void,
    labels: Record<string, string>,
    prefix: string,
  ) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.chips}>
        <Chip label={t.lessons.all} selected={!value} onPress={() => set(null)} />
        {values.map((v) => (
          <Chip
            key={v}
            label={labels[v]!}
            selected={value === v}
            onPress={() => set(v)}
            testID={`${prefix}-${v}`}
          />
        ))}
      </View>
    </ScrollView>
  );
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.lessons.intro}</Text>
      {row(LESSONS.subjects, subject, setSubject, t.lessons.subject, 'lesson-subject')}
      {row(LESSONS.levels, level, setLevel, t.lessons.level, 'lesson-level')}
      {row(LESSONS.modes, mode, setMode, t.lessons.mode, 'lesson-mode')}
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.lessons.none} />
      ) : (
        list.data.map((c) => (
          <Pressable
            key={c.id}
            onPress={() => router.push(`/cours/${c.id}`)}
            accessibilityRole="button"
            testID={`course-${c.title}`}
          >
            <Card>
              <View style={styles.wrap}>
                <Badge label={t.lessons.subject[c.subject]!} tone="brand" />
                <Badge label={t.lessons.level[c.level]!} tone="neutral" />
                <Badge label={t.lessons.mode[c.mode]!} tone="neutral" />
              </View>
              <Text style={styles.cardTitle}>{c.title}</Text>
              <View style={styles.line}>
                {c.verified ? <BadgeCheck color={colors.brand} size={14} /> : null}
                <Text style={styles.muted}>{c.tutor}</Text>
              </View>
              <View style={styles.line}>
                <MapPin color={colors.muted} size={14} />
                <Text style={styles.muted} numberOfLines={1}>
                  {c.zone}
                  {c.mode === 'home' && c.areas ? ` · ${c.areas}` : ''}
                </Text>
              </View>
              <Text style={styles.price}>
                {t.lessons.perSession(formatXaf(c.price), c.minutes)}
              </Text>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
});
