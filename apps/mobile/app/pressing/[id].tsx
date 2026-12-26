import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Card, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { LocationPicker, type PinnedLocation } from '../../src/ui/LocationPicker';
import { SlotPicker, slotIso } from '../../src/ui/SlotPicker';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';
import { ZonePicker } from '../../src/ui/ZonePicker';

const MIN_ORDER = 3_000;

/** Un pressing : ses pièces (quantités), le créneau de collecte, l'adresse, puis le paiement. */
export default function PressingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState<number | null>(10);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [landmark, setLandmark] = useState('');
  const [note, setNote] = useState('');
  const [location, setLocation] = useState<PinnedLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pressings = useQuery({
    queryKey: ['pressings'],
    queryFn: async () => unwrap(await api.GET('/v1/pressings')).items,
  });
  const pieces = useQuery({
    queryKey: ['products', 'pressing', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/products', { params: { query: { sellerId: id, limit: 50 } } }))
        .items,
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/pressing/${id}` } }} />;
  if (pieces.isPending) return <Loading />;
  if (pieces.isError)
    return <Failure message={errorMessage(pieces.error)} onRetry={() => void pieces.refetch()} />;
  const shop = pressings.data?.find((p) => p.id === id);
  const lines = pieces.data.filter((p) => (qty[p.id] ?? 0) > 0);
  const total = lines.reduce((n, p) => n + p.price * qty[p.id]!, 0);
  const count = lines.reduce((n, p) => n + qty[p.id]!, 0);
  const min = shop?.minOrder ?? MIN_ORDER;
  const valid = total >= min && hour !== null && !!zoneId && landmark.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/laundry/orders', {
          body: {
            sellerId: id,
            items: lines.map((p) => ({ productId: p.id, quantity: qty[p.id]! })),
            collectAt: slotIso(day, hour!),
            zoneId: zoneId!,
            landmark: landmark.trim(),
            ...(location ? { location } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      );
      router.replace(`/paiement/${created.checkoutId}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <>
          <View style={styles.totalRow}>
            <Text style={styles.muted}>
              {count ? t.laundry.count(count) : t.laundry.min(formatXaf(min))}
            </Text>
            <Text style={styles.total} testID="laundry-total">
              {formatXaf(total)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={total >= min ? t.laundry.pay(formatXaf(total)) : t.laundry.min(formatXaf(min))}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="laundry-pay"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: shop?.shopName ?? t.laundry.title }} />
      <Card>
        <Text style={styles.cardTitle}>{t.laundry.pieces}</Text>
        {pieces.data.map((p) => (
          <View key={p.id} testID={`laundry-piece-${p.title}`}>
            <Stepper
              label={p.title}
              hint={formatXaf(p.price)}
              value={qty[p.id] ?? 0}
              onChange={(n) => setQty((q) => ({ ...q, [p.id]: n }))}
              min={0}
              max={30}
            />
          </View>
        ))}
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.laundry.when}</Text>
        <SlotPicker
          day={day}
          hour={hour}
          onChange={(d, h) => {
            setDay(d);
            setHour(h);
          }}
          testPrefix="laundry-when"
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.laundry.where}</Text>
        <ZonePicker
          label={t.laundry.zone}
          value={zoneId}
          onChange={setZoneId}
          testPrefix="laundry-zone"
        />
        <Field
          label={t.laundry.landmark}
          value={landmark}
          onChangeText={setLandmark}
          placeholder={t.checkout.landmarkPlaceholder}
          testID="laundry-landmark"
        />
        <LocationPicker value={location} onChange={setLocation} />
        <Field
          label={t.laundry.note}
          value={note}
          onChangeText={setNote}
          placeholder={t.laundry.notePlaceholder}
          maxLength={300}
        />
      </Card>
      <Note icon={ShieldCheck}>{t.laundry.guarantee}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
