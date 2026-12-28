import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, FileText } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Chip } from '../../src/ui/Form';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

const CATEGORIES = ['all', 'etat-civil', 'identite', 'justice', 'transport'] as const;

/** Démarches administratives : mes dossiers en cours, puis le guide par catégorie. */
export default function ProceduresScreen() {
  const router = useRouter();
  const { user } = useSession();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('all');
  const guide = useQuery({
    queryKey: ['procedures', 'guide'],
    queryFn: async () => unwrap(await api.GET('/v1/procedures')).items,
    staleTime: 3_600_000,
  });
  const mine = useQuery({
    queryKey: ['procedures', 'mine'],
    enabled: !!user,
    queryFn: async () => unwrap(await api.GET('/v1/me/procedures')).items,
  });
  if (guide.isPending) return <Loading />;
  if (guide.isError)
    return <Failure message={errorMessage(guide.error)} onRetry={() => void guide.refetch()} />;
  const list = guide.data.filter((p) => category === 'all' || p.category === category);
  return (
    <Screen refreshing={mine.isRefetching} onRefresh={() => void mine.refetch()}>
      <Text style={styles.muted}>{t.procedures.intro}</Text>
      {mine.data?.length ? <Eyebrow>{t.procedures.mine}</Eyebrow> : null}
      {mine.data?.map((d) => (
        <Pressable
          key={d.id}
          onPress={() => router.push(`/demarches/dossier/${d.id}`)}
          accessibilityRole="button"
          testID={`dossier-${d.procedure.id}`}
        >
          <Card highlight={d.status === 'open'}>
            <View style={styles.between}>
              <Text style={styles.title}>{d.procedure.title}</Text>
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
            <Text style={styles.muted}>
              {d.appointmentAt ? formatDateTime(d.appointmentAt) : t.procedures.noAppointment}
              {d.place ? ` · ${d.place}` : ''}
            </Text>
          </Card>
        </Pressable>
      ))}
      <Eyebrow>{t.procedures.guide}</Eyebrow>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={t.procedures.category[c]!}
            selected={category === c}
            onPress={() => setCategory(c)}
            testID={`procedure-category-${c}`}
          />
        ))}
      </ScrollView>
      {list.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => router.push(`/demarches/${p.id}`)}
          accessibilityRole="button"
          testID={`procedure-${p.id}`}
        >
          <Card>
            <View style={styles.between}>
              <FileText color={colors.muted} size={18} />
              <View style={styles.flex}>
                <Text style={styles.title}>{p.title}</Text>
                <Text style={styles.muted}>
                  {p.office} · {p.pieces.length} pièces
                </Text>
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, paddingVertical: 2 },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  title: { color: colors.text, fontWeight: '700', fontSize: font.body, flexShrink: 1, flex: 1 },
  muted: { color: colors.muted, fontSize: font.small },
});
