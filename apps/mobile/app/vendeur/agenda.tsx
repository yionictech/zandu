import type { SellerClinic } from '@zandu/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HEALTH } from '@zandu/domain';
import { CheckCircle2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

const digits = (v: string) => v.replace(/\D/g, '');
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DURATIONS = [15, 20, 30, 45, 60] as const;

/** Cabinet médical : agenda du jour, actes, fiche (heures de consultation). */
export default function AgendaScreen() {
  return (
    <RequireRole role="seller">
      <Agenda />
    </RequireRole>
  );
}

function Agenda() {
  const queryClient = useQueryClient();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => dayFromToday(i)), []);
  const [day, setDay] = useState(days[0]!);
  const clinic = useQuery({
    queryKey: ['seller', 'clinic'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/clinic')),
  });
  const agenda = useQuery({
    queryKey: ['seller', 'appointments', day],
    queryFn: async () =>
      unwrap(await api.GET('/v1/seller/appointments', { params: { query: { date: day } } })).items,
    refetchInterval: 30_000,
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['seller', 'appointments'] });
  const act = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'done' | 'no-show' | 'cancel' }) =>
      action === 'done'
        ? unwrap(await api.POST('/v1/seller/appointments/{id}/done', { params: { path: { id } } }))
        : action === 'no-show'
          ? unwrap(
              await api.POST('/v1/seller/appointments/{id}/no-show', { params: { path: { id } } }),
            )
          : unwrap(
              await api.POST('/v1/seller/appointments/{id}/cancel', {
                params: { path: { id } },
                body: { reason: t.health.clinicCancelReason },
              }),
            ),
    onSuccess: refresh,
  });
  if (clinic.isPending) return <Loading />;
  if (clinic.isError)
    return <Failure message={errorMessage(clinic.error)} onRetry={() => void clinic.refetch()} />;
  const now = Date.now();
  return (
    <Screen
      refreshing={agenda.isRefetching}
      onRefresh={() => {
        void agenda.refetch();
        void clinic.refetch();
      }}
    >
      <Eyebrow>{t.health.agenda}</Eyebrow>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          {days.map((d, i) => (
            <Chip
              key={d}
              label={i === 0 ? t.health.today : formatDay(d)}
              selected={day === d}
              onPress={() => setDay(d)}
              testID={`agenda-day-${i}`}
            />
          ))}
        </View>
      </ScrollView>
      <ErrorText message={act.error ? errorMessage(act.error) : null} />
      {agenda.isPending ? (
        <Loading />
      ) : agenda.isError ? (
        <Failure message={errorMessage(agenda.error)} onRetry={() => void agenda.refetch()} />
      ) : agenda.data.length === 0 ? (
        <Empty message={t.health.noAppointments} />
      ) : (
        agenda.data.map((a) => {
          const started = Date.parse(a.startsAt) <= now;
          const open = a.status === 'booked';
          const busy = act.isPending && act.variables?.id === a.id;
          return (
            <Card key={a.id} highlight={open && started} testID="agenda-appointment">
              <View style={styles.row}>
                <Text style={styles.time}>{formatTime(a.startsAt)}</Text>
                <Badge label={t.health.status[a.status]!} tone={open ? 'brand' : 'neutral'} />
                <Text style={styles.muted}>
                  {a.pay === 'online'
                    ? t.health.paidOnline
                    : t.health.payOnsiteAmount(formatXaf(a.price))}
                </Text>
              </View>
              <Text style={styles.cardTitle}>{a.patient}</Text>
              <Text style={styles.muted}>
                {a.service} · {t.health.minutes(a.minutes)} · {a.phone}
              </Text>
              {a.reason ? <Text style={styles.body}>{a.reason}</Text> : null}
              {open && started ? (
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Button
                      label={t.health.markDone}
                      onPress={() => act.mutate({ id: a.id, action: 'done' })}
                      loading={busy}
                      testID="agenda-done"
                    />
                  </View>
                  {a.pay === 'onsite' ? (
                    <Button
                      label={t.health.noShow}
                      variant="ghost"
                      onPress={() => act.mutate({ id: a.id, action: 'no-show' })}
                      testID="agenda-no-show"
                    />
                  ) : null}
                </View>
              ) : open ? (
                <Button
                  label={t.health.clinicCancel}
                  variant="ghost"
                  onPress={() => act.mutate({ id: a.id, action: 'cancel' })}
                  loading={busy}
                  testID="agenda-cancel"
                />
              ) : null}
            </Card>
          );
        })
      )}

      <Eyebrow>{t.health.services}</Eyebrow>
      {clinic.data.profile ? (
        <Services services={clinic.data.services} />
      ) : (
        <Note icon={CheckCircle2}>{t.health.profileHint}</Note>
      )}
      <Profile profile={clinic.data.profile} />
    </Screen>
  );
}

function Services({ services }: { services: SellerClinic['services'] }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [minutes, setMinutes] = useState<(typeof DURATIONS)[number]>(30);
  const [price, setPrice] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller', 'clinic'] });
  const add = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/clinic/services', {
          body: { title: title.trim(), minutes, price: Number(price) },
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
    mutationFn: async (s: { id: string; active: boolean }) =>
      unwrap(
        await api.PATCH('/v1/seller/clinic/services/{id}', {
          params: { path: { id: s.id } },
          body: { active: !s.active },
        }),
      ),
    onSuccess: refresh,
  });
  return (
    <>
      {services.map((s) => (
        <Card key={s.id} testID="clinic-service">
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, !s.active && styles.off]}>{s.title}</Text>
              <Text style={styles.muted}>
                {t.health.serviceLine(s.minutes, formatXaf(s.price))}
              </Text>
            </View>
            <Button
              label={s.active ? t.health.withdraw : t.health.restore}
              variant="ghost"
              onPress={() => toggle.mutate(s)}
              loading={toggle.isPending && toggle.variables?.id === s.id}
            />
          </View>
        </Card>
      ))}
      {adding ? (
        <Card>
          <Field
            label={t.health.serviceTitle}
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            testID="service-title"
          />
          <Eyebrow>{t.health.duration}</Eyebrow>
          <View style={styles.wrap}>
            {DURATIONS.map((m) => (
              <Chip
                key={m}
                label={t.health.minutes(m)}
                selected={minutes === m}
                onPress={() => setMinutes(m)}
              />
            ))}
          </View>
          <Field
            label={t.health.servicePrice}
            value={price}
            onChangeText={(v) => setPrice(digits(v))}
            keyboardType="number-pad"
            testID="service-price"
          />
          <ErrorText message={add.error ? errorMessage(add.error) : null} />
          <Button
            label={t.health.addService}
            onPress={() => add.mutate()}
            disabled={title.trim().length < 3 || Number(price) < HEALTH.minPrice}
            loading={add.isPending}
            testID="service-add"
          />
        </Card>
      ) : (
        <Button
          label={t.health.addService}
          variant="secondary"
          onPress={() => setAdding(true)}
          testID="service-new"
        />
      )}
    </>
  );
}

/** Fiche : praticien, spécialité, adresse, paiement accepté ; heures (matin et après-midi). */
function Profile({ profile }: { profile: SellerClinic['profile'] }) {
  const queryClient = useQueryClient();
  const hours = profile?.hours ?? [];
  const first = (pick: (h: (typeof hours)[number]) => boolean) => hours.find(pick);
  const am = first((h) => h.from < '12:00');
  const pm = first((h) => h.from >= '12:00');
  const [practitioner, setPractitioner] = useState(profile?.practitioner ?? '');
  const [specialty, setSpecialty] = useState<(typeof HEALTH.specialties)[number]>(
    profile?.specialty ?? 'generaliste',
  );
  const [address, setAddress] = useState(profile?.address ?? '');
  const [landmark, setLandmark] = useState(profile?.landmark ?? '');
  const [about, setAbout] = useState(profile?.about ?? '');
  const [payment, setPayment] = useState<(typeof HEALTH.payments)[number]>(
    profile?.payment ?? 'both',
  );
  const [days, setDays] = useState<number[]>(
    hours.length ? [...new Set(hours.map((h) => h.day))] : [1, 2, 3, 4, 5],
  );
  const [from, setFrom] = useState(am?.from ?? '08:00');
  const [to, setTo] = useState(am?.to ?? '12:00');
  const [pmFrom, setPmFrom] = useState(pm?.from ?? '');
  const [pmTo, setPmTo] = useState(pm?.to ?? '');
  const [saved, setSaved] = useState(false);
  useEffect(
    () => setSaved(false),
    [practitioner, specialty, address, landmark, about, payment, days, from, to, pmFrom, pmTo],
  );
  const afternoon = TIME.test(pmFrom) && TIME.test(pmTo);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/seller/clinic', {
          body: {
            practitioner: practitioner.trim(),
            specialty,
            address: address.trim(),
            landmark: landmark.trim(),
            about: about.trim(),
            payment,
            hours: days.flatMap((day) => [
              { day, from, to },
              ...(afternoon ? [{ day, from: pmFrom, to: pmTo }] : []),
            ]),
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['seller', 'clinic'] });
      setSaved(true);
    },
  });
  return (
    <Card>
      <Eyebrow>{t.health.profile}</Eyebrow>
      <Field
        label={t.health.practitioner}
        value={practitioner}
        onChangeText={setPractitioner}
        maxLength={100}
        testID="clinic-practitioner"
      />
      <View style={styles.wrap}>
        {HEALTH.specialties.map((s) => (
          <Chip
            key={s}
            label={t.health.specialty[s]!}
            selected={specialty === s}
            onPress={() => setSpecialty(s)}
          />
        ))}
      </View>
      <Field
        label={t.health.address}
        value={address}
        onChangeText={setAddress}
        maxLength={200}
        testID="clinic-address"
      />
      <Field
        label={t.health.landmark}
        value={landmark}
        onChangeText={setLandmark}
        maxLength={200}
      />
      <Field
        label={t.health.about}
        value={about}
        onChangeText={setAbout}
        multiline
        maxLength={1000}
      />
      <Eyebrow>{t.health.payWith}</Eyebrow>
      <View style={styles.wrap}>
        {HEALTH.payments.map((p) => (
          <Chip
            key={p}
            label={t.health.payment[p]!}
            selected={payment === p}
            onPress={() => setPayment(p)}
          />
        ))}
      </View>
      <Eyebrow>{t.health.hours}</Eyebrow>
      <View style={styles.wrap}>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <Chip
            key={d}
            label={t.health.weekday[d]!}
            selected={days.includes(d)}
            onPress={() =>
              setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort()))
            }
          />
        ))}
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Field label={t.health.from} value={from} onChangeText={setFrom} maxLength={5} />
        </View>
        <View style={styles.flex}>
          <Field label={t.health.to} value={to} onChangeText={setTo} maxLength={5} />
        </View>
      </View>
      <Text style={styles.muted}>{t.health.afternoon}</Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Field label={t.health.from} value={pmFrom} onChangeText={setPmFrom} maxLength={5} />
        </View>
        <View style={styles.flex}>
          <Field label={t.health.to} value={pmTo} onChangeText={setPmTo} maxLength={5} />
        </View>
      </View>
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.health.saved}
        </Note>
      ) : null}
      <Button
        label={t.health.save}
        onPress={() => save.mutate()}
        disabled={
          practitioner.trim().length < 3 ||
          address.trim().length < 3 ||
          !days.length ||
          !TIME.test(from) ||
          !TIME.test(to)
        }
        loading={save.isPending}
        testID="clinic-save"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flex: { flex: 1, gap: 4 },
  time: { color: colors.text, fontWeight: '800', fontSize: font.title },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  off: { color: colors.muted, textDecorationLine: 'line-through' },
  muted: { color: colors.muted, fontSize: font.small },
});
