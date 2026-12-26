import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Card, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { LocationPicker, type PinnedLocation } from '../../src/ui/LocationPicker';
import { SlotPicker, slotIso } from '../../src/ui/SlotPicker';
import { Text } from '../../src/ui/Text';
import { ZonePicker } from '../../src/ui/ZonePicker';
import { Pressable } from 'react-native';

/**
 * Un artisan : ses prestations et la demande de devis (travail, date souhaitée, adresse).
 * L'artisan répond par un prix et un créneau ; on paie seulement après avoir accepté.
 */
export default function ArtisanScreen() {
  const { id, productId } = useLocalSearchParams<{ id: string; productId?: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [chosen, setChosen] = useState<string | null>(productId ?? null);
  const [description, setDescription] = useState('');
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState<number | null>(10);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [landmark, setLandmark] = useState('');
  const [location, setLocation] = useState<PinnedLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const artisans = useQuery({
    queryKey: ['artisans', 'all'],
    queryFn: async () => unwrap(await api.GET('/v1/artisans')).items,
  });
  const prestations = useQuery({
    queryKey: ['products', 'artisan', id],
    queryFn: async () =>
      unwrap(
        await api.GET('/v1/products', {
          params: { query: { sellerId: id, limit: 50, sort: 'newest' } },
        }),
      ).items,
  });

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: `/artisans/${id}` } }} />;
  if (prestations.isPending) return <Loading />;
  if (prestations.isError)
    return (
      <Failure
        message={errorMessage(prestations.error)}
        onRetry={() => void prestations.refetch()}
      />
    );
  const a = artisans.data?.find((x) => x.id === id);
  const valid =
    !!chosen &&
    description.trim().length >= 5 &&
    hour !== null &&
    !!zoneId &&
    landmark.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      unwrap(
        await api.POST('/v1/bookings', {
          body: {
            productId: chosen!,
            description: description.trim(),
            zoneId: zoneId!,
            landmark: landmark.trim(),
            ...(location ? { location } : {}),
            wantedAt: slotIso(day, hour!),
          },
        }),
      );
      router.replace({ pathname: '/devis', params: { sent: '1' } });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <>
          <ErrorText message={error} />
          <Button
            label={t.booking.send}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="booking-send"
          />
        </>
      }
    >
      <Stack.Screen options={{ title: a?.shopName ?? t.booking.title }} />
      {a ? (
        <Text style={styles.muted}>
          {a.zone} · {a.city}
          {a.openingHours ? ` · ${a.openingHours}` : ''}
        </Text>
      ) : null}
      <Card>
        <Text style={styles.cardTitle}>{t.booking.prestations}</Text>
        {prestations.data.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => setChosen(p.id)}
            style={[styles.option, chosen === p.id && styles.optionOn]}
            accessibilityRole="radio"
            accessibilityState={{ selected: chosen === p.id }}
            testID={`booking-prestation-${p.id}`}
          >
            <Text style={styles.body}>{p.title}</Text>
            <Text style={styles.muted}>{t.booking.from(formatXaf(p.price))}</Text>
          </Pressable>
        ))}
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.booking.describe}</Text>
        <Field
          label={t.booking.describe}
          value={description}
          onChangeText={setDescription}
          placeholder={t.booking.describePlaceholder}
          multiline
          maxLength={1000}
          testID="booking-description"
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.booking.when}</Text>
        <SlotPicker
          day={day}
          hour={hour}
          onChange={(d, h) => {
            setDay(d);
            setHour(h);
          }}
          testPrefix="booking-when"
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.booking.where}</Text>
        <ZonePicker
          label={t.booking.zone}
          value={zoneId}
          onChange={setZoneId}
          testPrefix="booking-zone"
        />
        <Field
          label={t.booking.landmark}
          value={landmark}
          onChangeText={setLandmark}
          placeholder={t.checkout.landmarkPlaceholder}
          testID="booking-landmark"
        />
        <LocationPicker value={location} onChange={setLocation} />
      </Card>
      <Note icon={ShieldCheck}>{t.booking.guarantee}</Note>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: font.small },
  option: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  optionOn: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
});
