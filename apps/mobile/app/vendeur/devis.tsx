import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { SlotPicker, slotIso } from '../../src/ui/SlotPicker';
import { Text } from '../../src/ui/Text';

type Request = Awaited<ReturnType<typeof load>>[number];
const load = async () => unwrap(await api.GET('/v1/seller/bookings')).items;

/** Demandes de devis reçues par l'artisan : répondre par un prix et un créneau, ou refuser. */
export default function SellerBookingsScreen() {
  return (
    <RequireRole role="seller">
      <Inbox />
    </RequireRole>
  );
}

function Inbox() {
  const list = useQuery({
    queryKey: ['seller', 'bookings'],
    queryFn: load,
    refetchInterval: 20_000,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      {list.data.length === 0 ? <Empty message={t.booking.inboxEmpty} /> : null}
      {list.data.map((b) => (
        <RequestCard key={b.id} request={b} />
      ))}
    </Screen>
  );
}

function RequestCard({ request: b }: { request: Request }) {
  const queryClient = useQueryClient();
  const open = b.status === 'requested' || b.status === 'quoted';
  const [price, setPrice] = useState(String(b.quoteAmount ?? b.product.price));
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState<number | null>(null);
  const [note, setNote] = useState(b.quoteNote ?? '');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller'] });
  const quote = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/bookings/{id}/quote', {
          params: { path: { id: b.id } },
          body: {
            amount: Number(price.replace(/\D/g, '')),
            slotAt: slotIso(day, hour!),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      ),
    onSuccess: refresh,
  });
  const decline = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/bookings/{id}/decline', {
          params: { path: { id: b.id } },
          body: { reason: t.booking.declineReason },
        }),
      ),
    onSuccess: refresh,
  });
  const error = quote.error ?? decline.error;
  return (
    <Card highlight={b.status === 'requested'} testID={`seller-booking-${b.status}`}>
      <View style={styles.row}>
        <Text style={[styles.title, styles.flex]}>{b.product.title}</Text>
        <Badge label={t.booking.status[b.status]} tone={open ? 'brand' : 'neutral'} />
      </View>
      <Text style={styles.muted}>{t.booking.client(b.clientName ?? '', b.zone)}</Text>
      <Text style={styles.body}>{b.description}</Text>
      <View style={styles.row}>
        <MapPin color={colors.muted} size={14} />
        <Text style={[styles.muted, styles.flex]}>{b.landmark}</Text>
      </View>
      <Text style={styles.muted}>{t.booking.wanted(formatDateTime(b.wantedAt))}</Text>
      {b.status === 'quoted' || b.status === 'accepted' ? (
        <Text style={styles.quote}>
          {t.booking.quote(formatXaf(b.quoteAmount ?? 0), formatDateTime(b.slotAt!))}
        </Text>
      ) : null}
      {open ? (
        <>
          <Field
            label={t.booking.price}
            value={price}
            onChangeText={setPrice}
            keyboardType="number-pad"
            testID="quote-price"
          />
          <Text style={styles.label}>{t.booking.slotPick}</Text>
          <SlotPicker
            day={day}
            hour={hour}
            onChange={(d, h) => {
              setDay(d);
              setHour(h);
            }}
            testPrefix="quote-slot"
          />
          <Field
            label={t.booking.note}
            value={note}
            onChangeText={setNote}
            placeholder={t.booking.notePlaceholder}
            maxLength={500}
          />
          <ErrorText message={error ? errorMessage(error) : null} />
          <Button
            label={t.booking.sendQuote}
            onPress={() => quote.mutate()}
            disabled={hour === null || !Number(price.replace(/\D/g, ''))}
            loading={quote.isPending}
            testID="quote-send"
          />
          <Button
            label={t.booking.decline}
            variant="ghost"
            onPress={() => decline.mutate()}
            loading={decline.isPending}
          />
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text },
  quote: { color: colors.text, fontWeight: '800' },
  label: { color: colors.muted, fontSize: font.small, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: font.small },
});
