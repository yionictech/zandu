import { useMutation, useQuery } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Lock, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf, isValidCongoPhone } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Souscrire une formule : assuré, détail (plaque…), mois payés d'avance, paiement. */
export default function SubscribeScreen() {
  const { planId } = useLocalSearchParams<{ planId: string }>();
  const { ready, user } = useSession();
  const plans = useQuery({
    queryKey: ['insurance', 'plans'],
    queryFn: async () => unwrap(await api.GET('/v1/insurance/plans')),
    staleTime: 3_600_000,
  });
  if (!ready || plans.isPending) return <Loading />;
  if (!user)
    return (
      <Redirect href={{ pathname: '/connexion', params: { next: `/assurances/${planId}` } }} />
    );
  if (plans.isError)
    return <Failure message={errorMessage(plans.error)} onRetry={() => void plans.refetch()} />;
  const plan = plans.data.items.find((p) => p.id === planId);
  if (!plan) return <Failure message={t.insurance.title} onRetry={() => void plans.refetch()} />;
  return (
    <Form plan={plan} months={plans.data.months} name={user.fullName ?? ''} phone={user.phone} />
  );
}

type Plan = Awaited<ReturnType<typeof loadPlans>>['items'][number];
const loadPlans = async () => unwrap(await api.GET('/v1/insurance/plans'));

function Form({
  plan,
  months: choices,
  name: defaultName,
  phone: defaultPhone,
}: {
  plan: Plan;
  months: number[];
  name: string;
  phone: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [detail, setDetail] = useState('');
  const [months, setMonths] = useState(1);
  const subscribe = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/insurance/policies', {
          body: {
            planId: plan.id,
            insuredName: name.trim(),
            insuredPhone: phone.trim(),
            ...(detail.trim() ? { detail: detail.trim() } : {}),
            months: months as 1 | 3 | 6 | 12,
          },
        }),
      ),
    onSuccess: (r) => router.replace(`/paiement/${r.checkoutId}`),
  });
  const valid =
    name.trim().length >= 2 && isValidCongoPhone(phone) && (!plan.detailLabel || detail.trim());
  const total = plan.monthly * months;
  return (
    <Screen
      footer={
        <>
          <ErrorText message={subscribe.error ? errorMessage(subscribe.error) : null} />
          <Button
            label={t.insurance.pay(formatXaf(total))}
            onPress={() => subscribe.mutate()}
            disabled={!valid}
            loading={subscribe.isPending}
            testID="insurance-pay"
          />
        </>
      }
    >
      <Card highlight>
        <View style={styles.inline}>
          <ShieldCheck color={colors.brand} size={22} />
          <Text style={styles.headline}>{plan.name}</Text>
        </View>
        <Text style={styles.body}>{plan.cover}</Text>
        <Text style={styles.price}>
          {formatXaf(plan.monthly)} {t.insurance.perMonth}
        </Text>
        <Text style={styles.muted}>
          {t.insurance.ceiling(formatXaf(plan.ceiling))} · {t.insurance.waiting(plan.waitingDays)}
        </Text>
      </Card>
      <Field
        label={t.insurance.insuredName}
        value={name}
        onChangeText={setName}
        maxLength={80}
        testID="insurance-name"
      />
      <Field
        label={t.insurance.insuredPhone}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        testID="insurance-phone"
      />
      {plan.detailLabel ? (
        <Field
          label={plan.detailLabel}
          value={detail}
          onChangeText={setDetail}
          maxLength={120}
          testID="insurance-detail"
        />
      ) : null}
      <Eyebrow>{t.insurance.months}</Eyebrow>
      <View style={styles.row}>
        {choices.map((m) => (
          <Chip
            key={m}
            label={t.insurance.monthsLabel(m)}
            selected={months === m}
            onPress={() => setMonths(m)}
            testID={`insurance-months-${m}`}
          />
        ))}
      </View>
      <Note icon={Lock}>{t.insurance.payNote}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  headline: { color: colors.text, fontWeight: '800', fontSize: font.title, flex: 1 },
  body: { color: colors.text, fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.headline },
  muted: { color: colors.muted, fontSize: font.small },
});
