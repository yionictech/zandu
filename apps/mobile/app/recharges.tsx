import { useMutation, useQuery } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, newIdempotencyKey, unwrap } from '../src/api';
import {
  displayPhone,
  formatXaf,
  groupThousands,
  isValidCongoPhone,
  suggestOperator,
} from '../src/format';
import { t } from '../src/i18n/fr';
import { useSession } from '../src/session';
import { colors, font, space } from '../src/theme';
import { Button } from '../src/ui/Button';
import { Chip, ErrorText, Field } from '../src/ui/Form';
import { Card, Note } from '../src/ui/kit';
import { Failure, Loading, Screen } from '../src/ui/Layout';
import { Text } from '../src/ui/Text';
import { ShieldCheck } from 'lucide-react-native';

type Tab = 'airtime' | 'data' | 'bill';
type Operator = 'mtn' | 'airtel';

/**
 * Recharges et factures : crédit et forfaits internet Airtel / MTN, factures (électricité
 * prépayée, eau, télévision). Payé par Mobile Money ; exécuté aussitôt, ou remboursé.
 */
export default function ServicesScreen() {
  const router = useRouter();
  const { ready, user } = useSession();
  const [tab, setTab] = useState<Tab>('airtime');
  const [phone, setPhone] = useState('');
  const [operator, setOperator] = useState<Operator>('mtn');
  const [amount, setAmount] = useState('1000');
  const [bundleId, setBundleId] = useState<string | null>(null);
  const [billerId, setBillerId] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ key: string; body: string } | null>(null);

  useEffect(() => {
    if (user && !phone) {
      setPhone(displayPhone(user.phone));
      setOperator(suggestOperator(user.phone) ?? 'mtn');
    }
  }, [user, phone]);

  const catalog = useQuery({
    queryKey: ['services', 'catalog'],
    queryFn: async () => unwrap(await api.GET('/v1/services/catalog')),
    staleTime: 3_600_000,
  });
  const lookup = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.GET('/v1/services/bills/lookup', {
          params: { query: { billerId: billerId!, reference } },
        }),
      ),
  });

  if (!ready) return <Loading />;
  if (!user) return <Redirect href={{ pathname: '/connexion', params: { next: '/recharges' } }} />;
  if (catalog.isPending) return <Loading />;
  if (catalog.isError)
    return <Failure message={errorMessage(catalog.error)} onRetry={() => void catalog.refetch()} />;
  const c = catalog.data;
  const biller = c.billers.find((b) => b.id === billerId);
  const typed = Number(amount.replace(/\D/g, '') || 0);
  const bill = lookup.data;
  const billAmount = bill ? (bill.amountDue ?? typed) : 0;

  let body:
    | { type: 'airtime'; operator: Operator; phone: string; amount: number }
    | { type: 'data'; phone: string; bundleId: string }
    | { type: 'bill'; billerId: string; reference: string; amount?: number }
    | null = null;
  let total = 0;
  if (tab === 'airtime' && isValidCongoPhone(phone) && typed >= c.minAirtime) {
    body = { type: 'airtime', operator, phone, amount: typed };
    total = typed;
  } else if (tab === 'data' && isValidCongoPhone(phone) && bundleId) {
    body = { type: 'data', phone, bundleId };
    total = c.bundles.find((b) => b.id === bundleId)?.price ?? 0;
  } else if (tab === 'bill' && bill && billAmount > 0) {
    body = {
      type: 'bill',
      billerId: bill.billerId,
      reference: bill.reference,
      ...(bill.amountDue === null ? { amount: typed } : {}),
    };
    total = billAmount + c.billFee;
  }

  const submit = async () => {
    if (!body) return;
    setBusy(true);
    setError(null);
    const serialized = JSON.stringify(body);
    if (attempt.current?.body !== serialized)
      attempt.current = { key: newIdempotencyKey(), body: serialized };
    try {
      const created = unwrap(
        await api.POST('/v1/services', {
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

  const phoneField = (
    <>
      <Field
        label={t.services2.phone}
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          const guess = suggestOperator(v);
          if (guess) setOperator(guess);
        }}
        keyboardType="phone-pad"
        testID="service-phone"
      />
      <View style={styles.wrap}>
        {(['mtn', 'airtel'] as const).map((op) => (
          <Chip
            key={op}
            label={op === 'mtn' ? 'MTN' : 'Airtel'}
            selected={operator === op}
            onPress={() => {
              setOperator(op);
              setBundleId(null);
            }}
            testID={`service-operator-${op}`}
          />
        ))}
      </View>
    </>
  );

  return (
    <Screen
      footer={
        <>
          <View style={styles.priceRow}>
            <Text style={styles.muted}>{t.services2.total}</Text>
            <Text style={styles.total} testID="service-total">
              {total ? formatXaf(total) : '—'}
            </Text>
          </View>
          <ErrorText message={error} />
          <Button
            label={total ? t.services2.pay(formatXaf(total)) : t.checkout.continue}
            onPress={() => void submit()}
            disabled={!body}
            loading={busy}
            testID="service-continue"
          />
        </>
      }
    >
      <View style={styles.wrap}>
        {(['airtime', 'data', 'bill'] as const).map((k) => (
          <Chip
            key={k}
            label={t.services2.tabs[k]}
            selected={tab === k}
            onPress={() => setTab(k)}
            testID={`service-tab-${k}`}
          />
        ))}
      </View>

      {tab === 'airtime' ? (
        <Card>
          <Text style={styles.cardTitle}>{t.services2.airtimeTitle}</Text>
          {phoneField}
          <View style={styles.wrap}>
            {c.airtimeAmounts.map((a) => (
              <Chip
                key={a}
                label={`${groupThousands(String(a))} FCFA`}
                selected={typed === a}
                onPress={() => setAmount(String(a))}
                testID={`service-amount-${a}`}
              />
            ))}
          </View>
          <Field
            label={t.services2.amount}
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
            testID="service-amount"
          />
        </Card>
      ) : null}

      {tab === 'data' ? (
        <Card>
          <Text style={styles.cardTitle}>{t.services2.dataTitle}</Text>
          {phoneField}
          {c.bundles
            .filter((b) => b.operator === operator)
            .map((b) => (
              <Chip
                key={b.id}
                label={`${b.label} · ${formatXaf(b.price)}`}
                selected={bundleId === b.id}
                onPress={() => setBundleId(b.id)}
                testID={`service-bundle-${b.id}`}
              />
            ))}
        </Card>
      ) : null}

      {tab === 'bill' ? (
        <Card>
          <Text style={styles.cardTitle}>{t.services2.billTitle}</Text>
          <View style={styles.wrap}>
            {c.billers.map((b) => (
              <Chip
                key={b.id}
                label={b.name}
                selected={billerId === b.id}
                onPress={() => {
                  setBillerId(b.id);
                  lookup.reset();
                }}
                testID={`service-biller-${b.id}`}
              />
            ))}
          </View>
          {biller ? (
            <>
              <Field
                label={biller.referenceLabel}
                value={reference}
                onChangeText={(v) => {
                  setReference(v);
                  lookup.reset();
                }}
                autoCapitalize="characters"
                testID="service-reference"
              />
              <Button
                label={t.services2.check}
                variant="secondary"
                onPress={() => lookup.mutate()}
                disabled={reference.trim().length < 4}
                loading={lookup.isPending}
                testID="service-check"
              />
              <ErrorText message={lookup.error ? errorMessage(lookup.error) : null} />
              {bill ? (
                <View style={styles.found} testID="service-bill">
                  <Text style={styles.body}>{bill.customerName}</Text>
                  {bill.amountDue !== null ? (
                    <Text style={styles.muted}>{t.services2.due(formatXaf(bill.amountDue))}</Text>
                  ) : (
                    <Field
                      label={t.services2.amount}
                      value={amount}
                      onChangeText={setAmount}
                      keyboardType="number-pad"
                      testID="service-bill-amount"
                    />
                  )}
                  <Text style={styles.muted}>{t.services2.fee(formatXaf(c.billFee))}</Text>
                </View>
              ) : null}
              {biller.token ? <Text style={styles.muted}>{t.services2.tokenHint}</Text> : null}
            </>
          ) : null}
        </Card>
      ) : null}

      <Note icon={ShieldCheck} tone="brand">
        {t.services2.guarantee}
      </Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  body: { color: colors.text, fontSize: font.body, fontWeight: '700' },
  found: { gap: space.sm },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  total: { color: colors.text, fontWeight: '800', fontSize: 20 },
});
