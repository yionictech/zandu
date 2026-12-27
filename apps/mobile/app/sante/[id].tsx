import { useQuery } from '@tanstack/react-query';
import { weekday } from '@zandu/domain';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { BadgeCheck, MapPin, ShieldCheck } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, queryClient, unwrap } from '../../src/api';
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

/** Un cabinet : motif, jour, heure libre, paiement d'avance ou sur place. */
export default function ClinicScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [pay, setPay] = useState<'online' | 'onsite' | null>(null);
  const [patient, setPatient] = useState(user?.fullName ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clinic = useQuery({
    queryKey: ['health', 'one', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/health/clinics/{id}', { params: { path: { id } } })),
  });
  const c = clinic.data;
  const service = c?.services.find((s) => s.id === serviceId) ?? c?.services[0];
  // Les 14 prochains jours où le cabinet consulte.
  const days = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => dayFromToday(i)).filter((d) =>
        c?.hours.some((h) => h.day === weekday(d)),
      ),
    [c],
  );
  const day = date ?? days[0] ?? null;
  const slots = useQuery({
    queryKey: ['health', 'slots', id, day, service?.id],
    enabled: !!day && !!service,
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/health/clinics/{id}/slots', {
          params: { path: { id }, query: { date: day!, serviceId: service!.id } },
        }),
      ).slots,
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/sante/${id}` } }} />;
  if (clinic.isPending) return <Loading />;
  if (clinic.isError || !c || !service)
    return <Failure message={errorMessage(clinic.error)} onRetry={() => void clinic.refetch()} />;
  const mode = c.payment === 'both' ? (pay ?? 'online') : c.payment;
  const ok = !!time && patient.trim().length >= 2;

  const submit = async () => {
    if (!time || !day) return;
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/health/clinics/{id}/appointments', {
          params: { path: { id } },
          body: {
            serviceId: service.id,
            date: day,
            time,
            pay: mode,
            patient: patient.trim(),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          },
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ['health'] });
      if (created.checkoutId) router.replace(`/paiement/${created.checkoutId}`);
      else router.replace('/sante/rendez-vous');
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
            <Text style={styles.muted}>
              {day && time ? `${formatDay(day)} · ${time}` : t.health.time}
            </Text>
            <Text style={styles.total} testID="health-total">
              {formatXaf(service.price)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={mode === 'online' ? t.health.pay(formatXaf(service.price)) : t.health.book}
            onPress={() => void submit()}
            disabled={!ok}
            loading={busy}
            testID="health-book"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: c.practitioner }} />
      <View style={styles.wrap}>
        <Badge label={t.health.specialty[c.specialty]!} tone="brand" />
        <Badge label={t.health.payment[c.payment]!} tone="neutral" />
      </View>
      <View style={styles.line}>
        {c.verified ? <BadgeCheck color={colors.brand} size={18} /> : null}
        <Text style={styles.title}>{c.practitioner}</Text>
      </View>
      <Text style={styles.body}>{c.clinic}</Text>
      <View style={styles.line}>
        <MapPin color={colors.muted} size={16} />
        <Text style={styles.muted}>
          {c.address} · {c.zone}
        </Text>
      </View>
      {c.landmark ? <Text style={styles.muted}>{c.landmark}</Text> : null}
      {c.about ? <Text style={styles.body}>{c.about}</Text> : null}

      <Eyebrow>{t.health.service}</Eyebrow>
      {c.services.map((s) => (
        <Chip
          key={s.id}
          label={`${s.title} · ${t.health.serviceLine(s.minutes, formatXaf(s.price))}`}
          selected={service.id === s.id}
          onPress={() => {
            setServiceId(s.id);
            setTime(null);
          }}
          testID={`health-service-${s.minutes}-${s.price}`}
        />
      ))}

      <Eyebrow>{t.health.day}</Eyebrow>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          {days.map((d, i) => (
            <Chip
              key={d}
              label={formatDay(d)}
              selected={day === d}
              onPress={() => {
                setDate(d);
                setTime(null);
              }}
              testID={`health-day-${i}`}
            />
          ))}
        </View>
      </ScrollView>
      <Eyebrow>{t.health.time}</Eyebrow>
      {slots.isPending ? (
        <Loading />
      ) : slots.data && slots.data.some((s) => s.free) ? (
        <View style={styles.wrap}>
          {slots.data.map((s) => (
            <Chip
              key={s.time}
              label={s.free ? s.time : `${s.time} ✕`}
              selected={time === s.time}
              onPress={() => (s.free ? setTime(s.time) : undefined)}
              testID={s.free ? `health-slot-${s.time}` : undefined}
            />
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>{t.health.noSlot}</Text>
      )}

      {c.payment === 'both' ? (
        <>
          <Eyebrow>{t.health.payWith}</Eyebrow>
          <View style={styles.wrap}>
            <Chip
              label={t.health.payOnline}
              selected={mode === 'online'}
              onPress={() => setPay('online')}
              testID="health-pay-online"
            />
            <Chip
              label={t.health.payOnsite}
              selected={mode === 'onsite'}
              onPress={() => setPay('onsite')}
              testID="health-pay-onsite"
            />
          </View>
        </>
      ) : null}
      <Field
        label={t.health.patient}
        value={patient}
        onChangeText={setPatient}
        maxLength={80}
        testID="health-patient"
      />
      <Field
        label={t.health.reason}
        value={reason}
        onChangeText={setReason}
        maxLength={300}
        testID="health-reason"
      />
      <Card>
        <Note icon={ShieldCheck}>{t.health.rules}</Note>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chips: { flexDirection: 'row', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
