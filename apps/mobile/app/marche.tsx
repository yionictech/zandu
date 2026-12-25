import { useQuery } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { ShoppingBasket } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, newIdempotencyKey, unwrap } from '../src/api';
import { formatXaf, groupThousands } from '../src/format';
import { t } from '../src/i18n/fr';
import { useSession } from '../src/session';
import { colors, font, space } from '../src/theme';
import { Button } from '../src/ui/Button';
import { Chip, ErrorText, Field } from '../src/ui/Form';
import { Card, Note } from '../src/ui/kit';
import { Loading, Screen } from '../src/ui/Layout';
import { LocationPicker, type PinnedLocation } from '../src/ui/LocationPicker';
import { Text } from '../src/ui/Text';
import { ZonePicker } from '../src/ui/ZonePicker';

const BUDGETS = [5_000, 10_000, 15_000, 25_000];

/**
 * Courses au marché : le marché, la liste (une ligne par article), un budget maximum et
 * l'adresse de livraison. On paie budget + course ; le reste du budget revient après le ticket.
 */
export default function MarketScreen() {
  const router = useRouter();
  const { ready, user } = useSession();
  const [marketZone, setMarketZone] = useState<string | null>(null);
  const [market, setMarket] = useState('');
  const [list, setList] = useState('');
  const [budget, setBudget] = useState('10000');
  const [note, setNote] = useState('');
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [landmark, setLandmark] = useState('');
  const [location, setLocation] = useState<PinnedLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ key: string; body: string } | null>(null);

  const lines = list
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);
  const amount = Number(budget.replace(/\D/g, '') || 0);
  const quote = useQuery({
    queryKey: ['errand-quote', marketZone, zoneId, amount],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/errands/quote', {
          params: { query: { marketZoneId: marketZone!, toZoneId: zoneId!, budget: amount } },
        }),
      ),
    enabled: !!marketZone && !!zoneId && amount > 0,
    retry: false,
  });

  if (!ready) return <Loading />;
  if (!user) return <Redirect href={{ pathname: '/connexion', params: { next: '/marche' } }} />;

  const valid =
    !!marketZone &&
    market.trim().length >= 3 &&
    lines.length > 0 &&
    !!zoneId &&
    landmark.trim().length >= 5 &&
    !!quote.data;

  const submit = async () => {
    setBusy(true);
    setError(null);
    const body = {
      market: { zoneId: marketZone!, name: market.trim() },
      lines,
      budget: amount,
      ...(note.trim() ? { note: note.trim() } : {}),
      delivery: {
        zoneId: zoneId!,
        landmark: landmark.trim(),
        ...(location ? { location } : {}),
      },
    };
    const serialized = JSON.stringify(body);
    if (attempt.current?.body !== serialized)
      attempt.current = { key: newIdempotencyKey(), body: serialized };
    try {
      const created = unwrap(
        await api.POST('/v1/errands', {
          params: { header: { 'Idempotency-Key': attempt.current.key } },
          body,
        }),
      );
      router.replace(`/paiement/${created.checkoutId}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const q = quote.data;
  return (
    <Screen
      footer={
        <>
          {q ? (
            <View style={styles.priceRow}>
              <Text style={styles.muted}>
                {formatXaf(q.budget)} + {t.errand.fee} {formatXaf(q.fee)}
              </Text>
              <Text style={styles.total} testID="errand-total">
                {formatXaf(q.total)}
              </Text>
            </View>
          ) : null}
          <ErrorText message={error ?? (quote.isError ? errorMessage(quote.error) : null)} />
          <Button
            label={q ? t.errand.pay(formatXaf(q.total)) : t.checkout.continue}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="errand-continue"
          />
        </>
      }
    >
      <Text style={styles.intro}>{t.errand.intro}</Text>
      <Card>
        <Text style={styles.cardTitle}>{t.errand.market}</Text>
        <ZonePicker
          label={t.errand.marketZone}
          value={marketZone}
          onChange={setMarketZone}
          testPrefix="errand-market-zone"
        />
        <View style={styles.wrap}>
          {t.errand.marketChips.map((name) => (
            <Chip
              key={name}
              label={name}
              selected={market === name}
              onPress={() => setMarket(name)}
            />
          ))}
        </View>
        <Field
          label={t.errand.marketName}
          value={market}
          onChangeText={setMarket}
          testID="errand-market"
        />
      </Card>
      <Card>
        <View style={styles.row}>
          <ShoppingBasket color={colors.brand} size={20} />
          <Text style={styles.cardTitle}>{t.errand.list}</Text>
          {lines.length ? <Text style={styles.muted}>{t.errand.lines(lines.length)}</Text> : null}
        </View>
        <Field
          label={t.errand.list}
          value={list}
          onChangeText={setList}
          placeholder={t.errand.listPlaceholder}
          multiline
          testID="errand-list-input"
        />
        <Field
          label={t.errand.note}
          value={note}
          onChangeText={setNote}
          placeholder={t.errand.notePlaceholder}
          maxLength={300}
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.errand.budget}</Text>
        <View style={styles.wrap}>
          {BUDGETS.map((b) => (
            <Chip
              key={b}
              label={`${groupThousands(String(b))} FCFA`}
              selected={amount === b}
              onPress={() => setBudget(String(b))}
              testID={`errand-budget-${b}`}
            />
          ))}
        </View>
        <Field
          label={t.errand.budget}
          value={budget}
          onChangeText={setBudget}
          keyboardType="number-pad"
          testID="errand-budget"
        />
        <Text style={styles.muted}>{t.errand.budgetHint}</Text>
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.errand.deliveryTitle}</Text>
        <ZonePicker
          label={t.checkout.zone}
          value={zoneId}
          onChange={setZoneId}
          testPrefix="errand-zone"
        />
        <Field
          label={t.checkout.landmark}
          value={landmark}
          onChangeText={setLandmark}
          placeholder={t.checkout.landmarkPlaceholder}
          multiline
          testID="errand-landmark"
        />
        <LocationPicker value={location} onChange={setLocation} testPrefix="errand-pin" />
      </Card>
      <Note icon={ShoppingBasket}>{t.errand.budgetHint}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body, flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  muted: { color: colors.muted, fontSize: font.small },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: 20 },
});
