import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { MapPin, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { Toggle } from '../../src/seller/ui';
import { useSession } from '../../src/session';
import { formatDay } from '../../src/stayDates';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { ProductImage } from '../../src/ui/ProductImage';
import { Text } from '../../src/ui/Text';

/** Un véhicule : caractéristiques, chauffeur, caution, conditions du loueur, paiement. */
export default function VehicleScreen() {
  const params = useLocalSearchParams<{
    id: string;
    start: string;
    end: string;
    driver?: string;
  }>();
  const { id, start, end } = params;
  const router = useRouter();
  const { ready, user } = useSession();
  const [wanted, setWanted] = useState(params.driver === '1');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vehicle = useQuery({
    queryKey: ['rentals', 'one', id, start, end],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/rentals/vehicles/{id}', {
          params: { path: { id }, query: { start, end } },
        }),
      ),
  });

  if (!ready) return <Loading />;
  if (!user)
    return (
      <Redirect
        href={{
          pathname: '/connexion',
          params: { next: `/location/${id}?start=${start}&end=${end}` },
        }}
      />
    );
  if (vehicle.isPending) return <Loading />;
  if (vehicle.isError)
    return <Failure message={errorMessage(vehicle.error)} onRetry={() => void vehicle.refetch()} />;
  const v = vehicle.data;
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  const driver = v.driver === 'always' ? true : v.driver === 'no' ? false : wanted;
  const total = days * (v.price + (driver ? v.driverPrice : 0));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/rentals/vehicles/{id}/bookings', {
          params: { path: { id } },
          body: { start, end, driver, ...(note.trim() ? { note: note.trim() } : {}) },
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
              {t.rentals.daysCount(days)} · {t.rentals.range(formatDay(start), formatDay(end))}
            </Text>
            <Text style={styles.total} testID="rental-total">
              {formatXaf(total)}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={v.available ? t.rentals.pay(formatXaf(total)) : t.rentals.busy}
            onPress={() => void submit()}
            disabled={!v.available}
            loading={busy}
            testID="rental-pay"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: v.name }} />
      {v.photo ? <ProductImage uri={v.photo} title={v.name} style={styles.cover} /> : null}
      <View style={styles.wrap}>
        <Badge label={t.rentals.category[v.category]!} tone="neutral" />
        <Badge label={t.rentals.seats(v.seats)} tone="neutral" />
        <Badge label={v.automatic ? t.rentals.automatic : t.rentals.manual} tone="neutral" />
        {v.airCon ? <Badge label={t.rentals.airCon} tone="neutral" /> : null}
      </View>
      <Text style={styles.title}>{v.name}</Text>
      <Text style={styles.price}>{t.rentals.perDay(formatXaf(v.price))}</Text>
      {v.description ? <Text style={styles.body}>{v.description}</Text> : null}
      <Card>
        <Eyebrow>{t.rentals.pickupAt}</Eyebrow>
        <Text style={styles.cardTitle}>{v.agency}</Text>
        <View style={styles.line}>
          <MapPin color={colors.muted} size={16} />
          <Text style={styles.body}>
            {v.address} · {v.zone}
          </Text>
        </View>
        {v.landmark ? <Text style={styles.muted}>{v.landmark}</Text> : null}
      </Card>
      <Card>
        {v.driver === 'optional' ? (
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>{t.rentals.driverToggle}</Text>
              <Text style={styles.muted}>{t.rentals.driverPrice(formatXaf(v.driverPrice))}</Text>
            </View>
            <Toggle
              value={wanted}
              onChange={setWanted}
              label={t.rentals.driverToggle}
              testID="rental-driver-choice"
            />
          </View>
        ) : (
          <Text style={styles.cardTitle}>
            {v.driver === 'always'
              ? `${t.rentals.driverOnly} · ${t.rentals.driverPrice(formatXaf(v.driverPrice))}`
              : t.rentals.noDriver}
          </Text>
        )}
        <Text style={styles.muted}>
          {v.deposit > 0 ? t.rentals.deposit(formatXaf(v.deposit)) : t.rentals.noDeposit}
        </Text>
      </Card>
      {v.conditions ? (
        <>
          <Eyebrow>{t.rentals.conditions}</Eyebrow>
          <Text style={styles.body}>{v.conditions}</Text>
        </>
      ) : null}
      <Field
        label={t.rentals.note}
        value={note}
        onChangeText={setNote}
        maxLength={300}
        testID="rental-note"
      />
      <Note icon={ShieldCheck}>{t.rentals.rules}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', aspectRatio: 1.6, borderRadius: radius.lg },
  title: { color: colors.text, fontWeight: '800', fontSize: font.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flex: { flex: 1, gap: 2 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  price: { color: colors.brand, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: font.title },
});
