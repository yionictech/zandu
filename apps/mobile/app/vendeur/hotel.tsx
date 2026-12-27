import type { SellerHotel } from '@zandu/api-client';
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

const AMENITIES = [
  'wifi',
  'clim',
  'eau_chaude',
  'petit_dejeuner',
  'parking',
  'groupe',
  'piscine',
  'tv',
] as const;

/** Hôte : réservations (arrivées du jour en tête), chambres, fiche de l'établissement. */
export default function HostScreen() {
  return (
    <RequireRole role="seller">
      <Host />
    </RequireRole>
  );
}

function Host() {
  const router = useRouter();
  const hotel = useQuery({
    queryKey: ['seller', 'hotel'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/hotel')),
  });
  const stays = useQuery({
    queryKey: ['seller', 'stays'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/stays')).items,
    refetchInterval: 30_000,
  });
  if (hotel.isPending || stays.isPending) return <Loading />;
  if (hotel.isError)
    return <Failure message={errorMessage(hotel.error)} onRetry={() => void hotel.refetch()} />;
  if (stays.isError)
    return <Failure message={errorMessage(stays.error)} onRetry={() => void stays.refetch()} />;
  const today = dayFromToday(0);
  const upcoming = stays.data.filter((s) => s.status === 'preparing');
  return (
    <Screen
      refreshing={stays.isRefetching}
      onRefresh={() => {
        void stays.refetch();
        void hotel.refetch();
      }}
    >
      <Eyebrow>{t.stays.bookings}</Eyebrow>
      {upcoming.length === 0 ? <Empty message={t.stays.noBookings} /> : null}
      {upcoming.map((s) => (
        <Pressable
          key={s.orderId}
          onPress={() => router.push(`/vendeur/commande/${s.orderId}`)}
          accessibilityRole="button"
          testID="host-stay"
        >
          <Card highlight={s.checkIn <= today}>
            <View style={styles.between}>
              <View style={styles.flex}>
                {s.checkIn <= today ? <Badge label={t.stays.today} tone="brand" /> : null}
                <Text style={styles.cardTitle}>{s.guest}</Text>
                <Text style={styles.muted}>
                  {t.stays.range(formatDay(s.checkIn), formatDay(s.checkOut))} ·{' '}
                  {t.stays.nightsCount(s.nights)}
                </Text>
                <Text style={styles.muted}>
                  {s.rooms} × {s.room} · {formatXaf(s.amount)}
                </Text>
                {s.note ? <Text style={styles.muted}>{s.note}</Text> : null}
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </View>
          </Card>
        </Pressable>
      ))}

      <Eyebrow>{t.stays.rooms}</Eyebrow>
      {hotel.data.profile ? (
        <Rooms rooms={hotel.data.rooms} />
      ) : (
        <Note icon={CheckCircle2}>{t.stays.profileHint}</Note>
      )}
      <Profile profile={hotel.data.profile} />
    </Screen>
  );
}

type Hotel = SellerHotel;

function Rooms({ rooms }: { rooms: Hotel['rooms'] }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [guests, setGuests] = useState(2);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller', 'hotel'] });
  const add = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/hotel/rooms', {
          body: { name: name.trim(), price: Number(price), quantity, guests },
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
    mutationFn: async (r: { id: string; active: boolean }) =>
      unwrap(
        await api.PATCH('/v1/seller/hotel/rooms/{id}', {
          params: { path: { id: r.id } },
          body: { active: !r.active },
        }),
      ),
    onSuccess: refresh,
  });
  return (
    <>
      {rooms.length === 0 ? <Text style={styles.muted}>{t.stays.noRooms}</Text> : null}
      {rooms.map((r) => (
        <Card key={r.id} testID="host-room">
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, !r.active && styles.off]}>{r.name}</Text>
              <Text style={styles.muted}>
                {t.stays.perNight(formatXaf(r.price))} · {r.quantity} ·{' '}
                {t.stays.roomGuests(r.guests)}
              </Text>
            </View>
            <Button
              label={r.active ? t.stays.withdraw : t.stays.restore}
              variant="ghost"
              onPress={() => toggle.mutate(r)}
              loading={toggle.isPending && toggle.variables?.id === r.id}
            />
          </View>
        </Card>
      ))}
      {adding ? (
        <Card>
          <Field label={t.stays.roomName} value={name} onChangeText={setName} testID="room-name" />
          <Field
            label={t.stays.roomPrice}
            value={price}
            onChangeText={(v) => setPrice(v.replace(/\D/g, ''))}
            keyboardType="number-pad"
            testID="room-price"
          />
          <Stepper
            label={t.stays.roomQuantity}
            value={quantity}
            onChange={setQuantity}
            min={1}
            max={200}
          />
          <Stepper
            label={t.stays.roomGuestsLabel}
            value={guests}
            onChange={setGuests}
            min={1}
            max={10}
          />
          <ErrorText message={add.error ? errorMessage(add.error) : null} />
          <Button
            label={t.stays.addRoom}
            onPress={() => add.mutate()}
            disabled={name.trim().length < 2 || Number(price) < 3000}
            loading={add.isPending}
            testID="room-add"
          />
        </Card>
      ) : (
        <Button
          label={t.stays.addRoom}
          variant="secondary"
          onPress={() => setAdding(true)}
          testID="room-new"
        />
      )}
    </>
  );
}

function Profile({ profile }: { profile: Hotel['profile'] }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<'hotel' | 'guesthouse'>(profile?.kind ?? 'guesthouse');
  const [address, setAddress] = useState(profile?.address ?? '');
  const [landmark, setLandmark] = useState(profile?.landmark ?? '');
  const [description, setDescription] = useState(profile?.description ?? '');
  const [amenities, setAmenities] = useState<string[]>(profile?.amenities ?? []);
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [kind, address, landmark, description, amenities]);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/seller/hotel', {
          body: {
            kind,
            address: address.trim(),
            landmark: landmark.trim(),
            description: description.trim(),
            amenities: amenities as (typeof AMENITIES)[number][],
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['seller', 'hotel'] });
      setSaved(true);
    },
  });
  return (
    <Card>
      <Eyebrow>{t.stays.profile}</Eyebrow>
      <View style={styles.wrap}>
        {(['guesthouse', 'hotel'] as const).map((k) => (
          <Chip key={k} label={t.stays.kind[k]!} selected={kind === k} onPress={() => setKind(k)} />
        ))}
      </View>
      <Field
        label={t.stays.address}
        value={address}
        onChangeText={setAddress}
        maxLength={200}
        testID="hotel-address"
      />
      <Field label={t.stays.landmark} value={landmark} onChangeText={setLandmark} maxLength={200} />
      <Field
        label={t.stays.description}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={2000}
      />
      <View style={styles.wrap}>
        {AMENITIES.map((a) => (
          <Chip
            key={a}
            label={t.stays.amenities[a]!}
            selected={amenities.includes(a)}
            onPress={() =>
              setAmenities((list) =>
                list.includes(a) ? list.filter((x) => x !== a) : [...list, a],
              )
            }
          />
        ))}
      </View>
      <ErrorText message={save.error ? errorMessage(save.error) : null} />
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.stays.saved}
        </Note>
      ) : null}
      <Button
        label={t.stays.save}
        onPress={() => save.mutate()}
        disabled={address.trim().length < 3}
        loading={save.isPending}
        testID="hotel-save"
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
