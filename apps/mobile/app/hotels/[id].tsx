import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { MapPin, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';

/** Un établissement : présentation, équipements, chambres libres aux dates, réservation. */
export default function HotelScreen() {
  const params = useLocalSearchParams<{
    id: string;
    checkIn: string;
    checkOut: string;
    guests?: string;
  }>();
  const { id, checkIn, checkOut } = params;
  const guests = Number(params.guests ?? 2);
  const router = useRouter();
  const { ready, user } = useSession();
  const [roomId, setRoomId] = useState<string | null>(null);
  const [rooms, setRooms] = useState(1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hotel = useQuery({
    queryKey: ['hotels', 'one', id, checkIn, checkOut],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/hotels/{id}', {
          params: { path: { id }, query: { checkIn, checkOut } },
        }),
      ),
  });

  if (!ready) return <Loading />;
  if (!user)
    return (
      <Redirect
        href={{
          pathname: '/connexion',
          params: { next: `/hotels/${id}?checkIn=${checkIn}&checkOut=${checkOut}` },
        }}
      />
    );
  if (hotel.isPending) return <Loading />;
  if (hotel.isError)
    return <Failure message={errorMessage(hotel.error)} onRetry={() => void hotel.refetch()} />;
  const h = hotel.data;
  const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
  const room = h.rooms.find((r) => r.id === roomId);
  const total = room ? room.price * nights * rooms : 0;

  const submit = async () => {
    if (!room) return;
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/hotels/{id}/bookings', {
          params: { path: { id } },
          body: {
            roomId: room.id,
            checkIn,
            checkOut,
            rooms,
            guests: Math.min(guests, room.guests * rooms),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      );
      router.replace(`/paiement/${created.checkoutId}`);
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
              {t.stays.nightsCount(nights)} ·{' '}
              {t.stays.range(formatDay(checkIn), formatDay(checkOut))}
            </Text>
            <Text style={styles.total} testID="stay-total">
              {formatXaf(total)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={room ? t.stays.pay(formatXaf(total)) : t.stays.pick}
            onPress={() => void submit()}
            disabled={!room}
            loading={busy}
            testID="stay-pay"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: h.name }} />
      {h.photo ? <ProductImage uri={h.photo} title={h.name} style={styles.cover} /> : null}
      <Badge label={t.stays.kind[h.kind]!} tone="neutral" />
      <Text style={styles.title}>{h.name}</Text>
      <View style={styles.line}>
        <MapPin color={colors.muted} size={16} />
        <Text style={styles.body}>
          {h.address} · {h.zone}
        </Text>
      </View>
      {h.landmark ? <Text style={styles.muted}>{h.landmark}</Text> : null}
      {h.description ? <Text style={styles.body}>{h.description}</Text> : null}
      <View style={styles.wrap}>
        {h.amenities.map((a) => (
          <Badge key={a} label={t.stays.amenities[a] ?? a} tone="neutral" />
        ))}
      </View>
      <Eyebrow>{t.stays.rooms}</Eyebrow>
      {h.rooms.map((r) => {
        const chosen = r.id === roomId;
        return (
          <Pressable
            key={r.id}
            onPress={() => {
              if (r.left === 0) return;
              setRoomId(r.id);
              setRooms(Math.max(1, Math.min(rooms, r.left)));
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: chosen, disabled: r.left === 0 }}
            testID={`stay-room-${r.name}`}
          >
            <Card highlight={chosen}>
              <View style={styles.roomRow}>
                <ProductImage uri={r.photo ?? null} title={r.name} style={styles.roomPhoto} />
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{r.name}</Text>
                  <Text style={styles.muted}>{t.stays.roomGuests(r.guests)}</Text>
                  {r.description ? <Text style={styles.muted}>{r.description}</Text> : null}
                  <Text style={styles.price}>{t.stays.perNight(formatXaf(r.price))}</Text>
                  <Text style={styles.muted}>{t.stays.left(r.left)}</Text>
                </View>
                <Badge
                  label={chosen ? t.stays.chosen : t.stays.choose}
                  tone={chosen ? 'brand' : 'neutral'}
                />
              </View>
            </Card>
          </Pressable>
        );
      })}
      {room ? (
        <Card>
          <View testID="stay-rooms">
            <Stepper
              label={t.stays.roomsCount}
              value={rooms}
              onChange={setRooms}
              min={1}
              max={Math.min(5, room.left)}
            />
          </View>
          <Field
            label={t.stays.note}
            value={note}
            onChangeText={setNote}
            maxLength={300}
            testID="stay-note"
          />
        </Card>
      ) : null}
      <Note icon={ShieldCheck}>{t.stays.rules}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', aspectRatio: 1.6, borderRadius: radius.lg },
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  roomRow: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  roomPhoto: { width: 72, height: 72, borderRadius: radius.md },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.small },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
