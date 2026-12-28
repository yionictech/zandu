import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ChevronRight, ShieldCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { dayLabel, policyTone } from '../../src/insurance';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Badge, Card, Eyebrow } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Petites assurances : mes contrats, puis les formules. */
export default function InsuranceScreen() {
  const router = useRouter();
  const { user } = useSession();
  const plans = useQuery({
    queryKey: ['insurance', 'plans'],
    queryFn: async () => unwrap(await api.GET('/v1/insurance/plans')),
    staleTime: 3_600_000,
  });
  const mine = useQuery({
    queryKey: ['insurance', 'mine'],
    enabled: !!user,
    queryFn: async () => unwrap(await api.GET('/v1/insurance/policies')).items,
  });
  if (plans.isPending) return <Loading />;
  if (plans.isError)
    return <Failure message={errorMessage(plans.error)} onRetry={() => void plans.refetch()} />;
  return (
    <Screen refreshing={mine.isRefetching} onRefresh={() => void mine.refetch()}>
      <Text style={styles.muted}>{t.insurance.intro}</Text>
      {mine.data?.length ? <Eyebrow>{t.insurance.mine}</Eyebrow> : null}
      {mine.data?.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => router.push(`/assurances/contrat/${p.id}`)}
          accessibilityRole="button"
          testID={`policy-${p.plan.id}`}
        >
          <Card highlight={p.state === 'active'}>
            <View style={styles.between}>
              <Text style={styles.title}>{p.plan.name}</Text>
              <Badge label={t.insurance.state[p.state]!} tone={policyTone(p.state)} />
            </View>
            <Text style={styles.muted}>
              {p.insuredName}
              {p.paidUntil ? ` · ${t.insurance.until(dayLabel(p.paidUntil))}` : ''}
            </Text>
          </Card>
        </Pressable>
      ))}
      <Eyebrow>{t.insurance.plans}</Eyebrow>
      {plans.data.items.map((plan) => (
        <Pressable
          key={plan.id}
          onPress={() => router.push(`/assurances/${plan.id}`)}
          accessibilityRole="button"
          testID={`plan-${plan.id}`}
        >
          <Card>
            <View style={styles.between}>
              <ShieldCheck color={colors.brand} size={20} />
              <View style={styles.flex}>
                <Text style={styles.title}>{plan.name}</Text>
                <Text style={styles.muted}>{plan.cover}</Text>
                <Text style={styles.price}>
                  {formatXaf(plan.monthly)} {t.insurance.perMonth}
                </Text>
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}
      <Text style={styles.muted}>{t.insurance.insurer(plans.data.insurer)}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  title: { color: colors.text, fontWeight: '700', fontSize: font.body, flex: 1 },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
});
