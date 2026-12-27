import { useQuery } from '@tanstack/react-query';
import { HEALTH } from '@zandu/domain';
import { useRouter } from 'expo-router';
import { BadgeCheck, CalendarDays, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useCity } from '../../src/prefs';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

type Specialty = (typeof HEALTH.specialties)[number];

/** Rendez-vous médecin : cabinets par spécialité. */
export default function ClinicsScreen() {
  const router = useRouter();
  const [city] = useCity();
  const [specialty, setSpecialty] = useState<Specialty | null>(null);
  const list = useQuery({
    queryKey: ['health', city, specialty],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/health/clinics', {
          params: { query: { city, ...(specialty ? { specialty } : {}) } },
        }),
      ).items,
  });
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={styles.muted}>{t.health.intro}</Text>
      <Button
        label={t.health.myLink}
        variant="secondary"
        onPress={() => router.push('/sante/rendez-vous')}
        testID="health-mine"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          <Chip label={t.health.all} selected={!specialty} onPress={() => setSpecialty(null)} />
          {HEALTH.specialties.map((s) => (
            <Chip
              key={s}
              label={t.health.specialty[s]!}
              selected={specialty === s}
              onPress={() => setSpecialty(s)}
              testID={`health-specialty-${s}`}
            />
          ))}
        </View>
      </ScrollView>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <Empty message={t.health.none} />
      ) : (
        list.data.map((c) => (
          <Pressable
            key={c.id}
            onPress={() => router.push(`/sante/${c.id}`)}
            accessibilityRole="button"
            testID={`clinic-${c.clinic}`}
          >
            <Card>
              <View style={styles.wrap}>
                <Badge label={t.health.specialty[c.specialty]!} tone="brand" />
                <Badge label={t.health.payment[c.payment]!} tone="neutral" />
              </View>
              <View style={styles.line}>
                {c.verified ? <BadgeCheck color={colors.brand} size={16} /> : null}
                <Text style={styles.cardTitle}>{c.practitioner}</Text>
              </View>
              <Text style={styles.muted}>{c.clinic}</Text>
              <View style={styles.line}>
                <MapPin color={colors.muted} size={14} />
                <Text style={styles.muted} numberOfLines={1}>
                  {c.address} · {c.zone}
                </Text>
              </View>
              <View style={styles.line}>
                <CalendarDays color={colors.brand} size={14} />
                <Text style={styles.price}>
                  {t.health.fromPrice(formatXaf(Math.min(...c.services.map((s) => s.price))))}
                </Text>
              </View>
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
