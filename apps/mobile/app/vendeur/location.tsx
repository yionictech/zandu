import type { SellerRental } from '@zandu/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { CheckCircle2, ChevronRight } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { dayFromToday, formatDay } from '../../src/stayDates';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';

const CATEGORIES = ['citadine', 'berline', 'suv', 'pickup', 'minibus'] as const;
const DRIVERS = ['no', 'optional', 'always'] as const;
const digits = (v: string) => v.replace(/\D/g, '');

/** Loueur : locations (retraits du jour en tête), véhicules, fiche. */
export default function RentalAgencyScreen() {
  return (
    <RequireRole role="seller">
      <Agency />
    </RequireRole>
  );
}

function Agency() {
  const router = useRouter();
  const agency = useQuery({
    queryKey: ['seller', 'rental'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/rental')),
  });
  const rentals = useQuery({
    queryKey: ['seller', 'rentals'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/rentals')).items,
    refetchInterval: 30_000,
  });
  if (agency.isPending || rentals.isPending) return <Loading />;
  if (agency.isError)
    return <Failure message={errorMessage(agency.error)} onRetry={() => void agency.refetch()} />;
  if (rentals.isError)
    return <Failure message={errorMessage(rentals.error)} onRetry={() => void rentals.refetch()} />;
  const today = dayFromToday(0);
  const upcoming = rentals.data.filter((r) => r.status === 'preparing');
  return (
    <Screen
      refreshing={rentals.isRefetching}
      onRefresh={() => {
        void rentals.refetch();
        void agency.refetch();
      }}
    >
      <Eyebrow>{t.rentals.bookings}</Eyebrow>
      {upcoming.length === 0 ? <Empty message={t.rentals.noBookings} /> : null}
      {upcoming.map((r) => (
        <Pressable
          key={r.orderId}
          onPress={() => router.push(`/vendeur/commande/${r.orderId}`)}
          accessibilityRole="button"
          testID="agency-rental"
        >
          <Card highlight={r.start <= today}>
            <View style={styles.between}>
              <View style={styles.flex}>
                {r.pickedUpAt ? (
                  <Badge label={t.rentals.out} tone="neutral" />
                ) : r.start <= today ? (
                  <Badge label={t.rentals.today} tone="brand" />
                ) : null}
                <Text style={styles.cardTitle}>{r.customer}</Text>
                <Text style={styles.muted}>
                  {t.rentals.range(formatDay(r.start), formatDay(r.end))} ·{' '}
                  {t.rentals.daysCount(r.days)}
                </Text>
                <Text style={styles.muted}>
                  {r.vehicle}
                  {r.withDriver ? ` · ${t.rentals.withDriver}` : ''} · {formatXaf(r.amount)}
                </Text>
                {r.note ? <Text style={styles.muted}>{r.note}</Text> : null}
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}

      <Eyebrow>{t.rentals.vehicles}</Eyebrow>
      {agency.data.profile ? (
        <Vehicles vehicles={agency.data.vehicles} />
      ) : (
        <Note icon={CheckCircle2}>{t.rentals.profileHint}</Note>
      )}
      <Profile profile={agency.data.profile} />
    </Screen>
  );
}

function Vehicles({ vehicles }: { vehicles: SellerRental['vehicles'] }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('berline');
  const [seats, setSeats] = useState(5);
  const [price, setPrice] = useState('');
  const [driver, setDriver] = useState<(typeof DRIVERS)[number]>('optional');
  const [driverPrice, setDriverPrice] = useState('');
  const [deposit, setDeposit] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller', 'rental'] });
  const add = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/rental/vehicles', {
          body: {
            name: name.trim(),
            category,
            seats,
            price: Number(price),
            driver,
            driverPrice: driver === 'no' ? 0 : Number(driverPrice || 0),
            deposit: Number(deposit || 0),
          },
        }),
      ),
    onSuccess: () => {
      setAdding(false);
      setName('');
      setPrice('');
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: async (v: { id: string; active: boolean }) =>
      unwrap(
        await api.PATCH('/v1/seller/rental/vehicles/{id}', {
          params: { path: { id: v.id } },
          body: { active: !v.active },
        }),
      ),
    onSuccess: refresh,
  });
  return (
    <>
      {vehicles.length === 0 ? <Text style={styles.muted}>{t.rentals.noVehicles}</Text> : null}
      {vehicles.map((v) => (
        <Card key={v.id} testID="agency-vehicle">
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, !v.active && styles.off]}>{v.name}</Text>
              <Text style={styles.muted}>
                {t.rentals.perDay(formatXaf(v.price))} · {t.rentals.seats(v.seats)} ·{' '}
                {t.rentals.driverOption[v.driver]}
              </Text>
            </View>
            <Button
              label={v.active ? t.rentals.withdraw : t.rentals.restore}
              variant="ghost"
              onPress={() => toggle.mutate(v)}
              loading={toggle.isPending && toggle.variables?.id === v.id}
            />
          </View>
        </Card>
      ))}
      {adding ? (
        <Card>
          <Field
            label={t.rentals.vehicleName}
            value={name}
            onChangeText={setName}
            testID="vehicle-name"
          />
          <View style={styles.wrap}>
            {CATEGORIES.map((c) => (
              <Chip
                key={c}
                label={t.rentals.category[c]!}
                selected={category === c}
                onPress={() => setCategory(c)}
              />
            ))}
          </View>
          <Stepper
            label={t.rentals.vehicleSeats}
            value={seats}
            onChange={setSeats}
            min={2}
            max={30}
          />
          <Field
            label={t.rentals.vehiclePrice}
            value={price}
            onChangeText={(v) => setPrice(digits(v))}
            keyboardType="number-pad"
            testID="vehicle-price"
          />
          <View style={styles.wrap}>
            {DRIVERS.map((d) => (
              <Chip
                key={d}
                label={t.rentals.driverOption[d]!}
                selected={driver === d}
                onPress={() => setDriver(d)}
              />
            ))}
          </View>
          {driver !== 'no' ? (
            <Field
              label={t.rentals.vehicleDriverPrice}
              value={driverPrice}
              onChangeText={(v) => setDriverPrice(digits(v))}
              keyboardType="number-pad"
            />
          ) : null}
          <Field
            label={t.rentals.vehicleDeposit}
            value={deposit}
            onChangeText={(v) => setDeposit(digits(v))}
            keyboardType="number-pad"
          />
          <ErrorText message={add.error ? errorMessage(add.error) : null} />
          <Button
            label={t.rentals.addVehicle}
            onPress={() => add.mutate()}
            disabled={name.trim().length < 2 || Number(price) < 10_000}
            loading={add.isPending}
            testID="vehicle-add"
          />
        </Card>
      ) : (
        <Button
          label={t.rentals.addVehicle}
          variant="secondary"
          onPress={() => setAdding(true)}
          testID="vehicle-new"
        />
      )}
    </>
  );
}

function Profile({ profile }: { profile: SellerRental['profile'] }) {
  const queryClient = useQueryClient();
  const [address, setAddress] = useState(profile?.address ?? '');
  const [landmark, setLandmark] = useState(profile?.landmark ?? '');
  const [conditions, setConditions] = useState(profile?.conditions ?? '');
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [address, landmark, conditions]);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/seller/rental', {
          body: {
            address: address.trim(),
            landmark: landmark.trim(),
            conditions: conditions.trim(),
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['seller', 'rental'] });
      setSaved(true);
    },
  });
  return (
    <Card>
      <Eyebrow>{t.rentals.profile}</Eyebrow>
      <Field
        label={t.rentals.address}
        value={address}
        onChangeText={setAddress}
        maxLength={200}
        testID="agency-address"
      />
      <Field
        label={t.rentals.landmark}
        value={landmark}
        onChangeText={setLandmark}
        maxLength={200}
      />
      <Field
        label={t.rentals.conditionsLabel}
        value={conditions}
        onChangeText={setConditions}
        multiline
        maxLength={2000}
      />
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.rentals.saved}
        </Note>
      ) : null}
      <Button
        label={t.rentals.save}
        onPress={() => save.mutate()}
        disabled={address.trim().length < 3}
        loading={save.isPending}
        testID="agency-save"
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
