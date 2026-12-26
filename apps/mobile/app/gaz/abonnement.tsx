import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { EVERY_DAYS, GAS, WATER } from '../../src/refill';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { chosenOptions, DishOptionsPicker } from '../../src/ui/DishOptions';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { LocationPicker, type PinnedLocation } from '../../src/ui/LocationPicker';
import { Stepper } from '../../src/ui/Stepper';
import { Text } from '../../src/ui/Text';
import { ZonePicker } from '../../src/ui/ZonePicker';

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'Africa/Brazzaville',
});

/** Nouvel abonnement : produit, choix (échange ou consigne), fréquence, adresse. */
export default function NewRefillScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const [productId, setProductId] = useState<string | null>(null);
  const [choices, setChoices] = useState<Array<string | null>>([]);
  const [quantity, setQuantity] = useState(1);
  const [every, setEvery] = useState<(typeof EVERY_DAYS)[number]>(14);
  const [firstDay, setFirstDay] = useState(0);
  const [recipient, setRecipient] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user ? displayPhone(user.phone) : '');
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [landmark, setLandmark] = useState('');
  const [location, setLocation] = useState<PinnedLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => ({
        offset: i,
        label:
          i === 0
            ? t.refill.today
            : i === 1
              ? t.refill.tomorrow
              : dayLabel.format(new Date(Date.now() + i * 86_400_000)),
      })),
    [],
  );

  const products = useQuery({
    queryKey: ['products', 'refill', 'all'],
    queryFn: async () => {
      const [gas, water] = await Promise.all(
        [GAS, WATER].map(
          async (categoryId) =>
            unwrap(await api.GET('/v1/products', { params: { query: { categoryId, limit: 50 } } }))
              .items,
        ),
      );
      return [...gas!, ...water!];
    },
  });
  const detail = useQuery({
    queryKey: ['product', productId],
    queryFn: async () =>
      unwrap(await api.GET('/v1/products/{id}', { params: { path: { id: productId! } } })),
    enabled: !!productId,
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/gaz/abonnement' } }} />;
  if (products.isPending) return <Loading />;
  if (products.isError)
    return (
      <Failure message={errorMessage(products.error)} onRetry={() => void products.refetch()} />
    );

  const groups = detail.data?.options ?? [];
  const picked = detail.data ? chosenOptions(groups, choices) : null;
  const valid =
    !!picked &&
    !!zoneId &&
    recipient.trim().length >= 2 &&
    phone.trim().length >= 8 &&
    landmark.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // Première recharge : le jour choisi, à 8 h à Pointe-Noire (7 h UTC).
      const first = new Date(Date.now() + firstDay * 86_400_000);
      const firstAt =
        firstDay === 0
          ? new Date()
          : new Date(
              `${new Date(first.getTime() + 3_600_000).toISOString().slice(0, 10)}T07:00:00Z`,
            );
      unwrap(
        await api.POST('/v1/refills/subscriptions', {
          body: {
            productId: productId!,
            ...(picked!.options.length ? { options: picked!.options } : {}),
            quantity,
            everyDays: every,
            firstAt: firstAt.toISOString(),
            delivery: {
              zoneId: zoneId!,
              recipientName: recipient.trim(),
              phone: phone.trim(),
              landmark: landmark.trim(),
              ...(location ? { location } : {}),
            },
          },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ['refills'] });
      router.back();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const unit = detail.data ? detail.data.price + (picked?.extra ?? 0) : null;
  return (
    <Screen
      footer={
        <>
          {unit !== null ? (
            <Text style={styles.total} testID="refill-total">
              {quantity} × {formatXaf(unit)} · {t.refill.every(every)}
            </Text>
          ) : null}
          <ErrorText message={error} />
          <Button
            label={t.refill.save}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="refill-save"
          />
        </>
      }
    >
      <Card>
        <Text style={styles.cardTitle}>{t.refill.product}</Text>
        {products.data.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => {
              setProductId(p.id);
              setChoices([]);
            }}
            style={[styles.option, productId === p.id && styles.optionOn]}
            accessibilityRole="radio"
            accessibilityState={{ selected: productId === p.id }}
            testID={`refill-product-${p.id}`}
          >
            <Text style={styles.body}>{p.title}</Text>
            <Text style={styles.muted}>
              {formatXaf(p.price)} · {p.seller.shopName}
            </Text>
          </Pressable>
        ))}
        {groups.length ? (
          <DishOptionsPicker groups={groups} value={choices} onChange={setChoices} />
        ) : null}
        <Stepper
          label={t.refill.quantity}
          value={quantity}
          onChange={setQuantity}
          min={1}
          max={4}
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.refill.frequency}</Text>
        <View style={styles.chips}>
          {EVERY_DAYS.map((d) => (
            <Chip
              key={d}
              label={t.refill.every(d)}
              selected={every === d}
              onPress={() => setEvery(d)}
              testID={`refill-every-${d}`}
            />
          ))}
        </View>
        <Eyebrow>{t.refill.first}</Eyebrow>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {days.map((d) => (
            <Chip
              key={d.offset}
              label={d.label}
              selected={firstDay === d.offset}
              onPress={() => setFirstDay(d.offset)}
              testID={`refill-first-${d.offset}`}
            />
          ))}
        </ScrollView>
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.refill.where}</Text>
        <Field label={t.refill.recipient} value={recipient} onChangeText={setRecipient} />
        <Field
          label={t.refill.phone}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
        />
        <ZonePicker
          label={t.refill.zone}
          value={zoneId}
          onChange={setZoneId}
          testPrefix="refill-zone"
        />
        <Field
          label={t.refill.landmark}
          value={landmark}
          onChangeText={setLandmark}
          placeholder={t.checkout.landmarkPlaceholder}
          testID="refill-landmark"
        />
        <LocationPicker value={location} onChange={setLocation} />
      </Card>
      <Note icon={ShieldCheck}>{t.refill.rules}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: font.small },
  total: { color: colors.text, fontWeight: '800', fontSize: font.body, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingVertical: 2 },
  option: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  optionOn: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
});
