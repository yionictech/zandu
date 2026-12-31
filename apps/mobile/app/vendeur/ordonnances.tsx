import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { formatDateTime, formatXaf } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Badge, Card } from '../../src/ui/kit';
import { Empty, Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';
import { Text } from '../../src/ui/Text';

type Rx = Awaited<ReturnType<typeof load>>[number];
const load = async () => unwrap(await api.GET('/v1/seller/prescriptions')).items;
interface Draft {
  name: string;
  quantity: string;
  unitPrice: string;
  substitute: boolean;
}
const digits = (s: string) => Number(s.replace(/\D/g, '')) || 0;

/** Ordonnances reçues par la pharmacie : lire les photos, répondre par un devis, ou refuser. */
export default function SellerPrescriptionsScreen() {
  return (
    <RequireRole role="seller">
      <Inbox />
    </RequireRole>
  );
}

function Inbox() {
  const list = useQuery({
    queryKey: ['seller', 'prescriptions'],
    queryFn: load,
    refetchInterval: 20_000,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      {list.data.length === 0 ? <Empty message={t.prescription.inboxEmpty} /> : null}
      {list.data.map((r) => (
        <RxCard key={r.id} rx={r} />
      ))}
    </Screen>
  );
}

function RxCard({ rx: r }: { rx: Rx }) {
  const queryClient = useQueryClient();
  const open = r.status === 'requested' || r.status === 'quoted' || r.status === 'expired';
  const [lines, setLines] = useState<Draft[]>(
    r.quote?.lines.map((l) => ({
      name: l.name,
      quantity: String(l.quantity),
      unitPrice: String(l.unitPrice),
      substitute: !!l.substitute,
    })) ?? [{ name: '', quantity: '1', unitPrice: '', substitute: false }],
  );
  const [note, setNote] = useState(r.quote?.note ?? '');
  const total = lines.reduce((n, l) => n + digits(l.quantity) * digits(l.unitPrice), 0);
  const valid = lines.every(
    (l) => l.name.trim().length >= 2 && digits(l.quantity) > 0 && digits(l.unitPrice) > 0,
  );
  const update = (i: number, patch: Partial<Draft>) =>
    setLines((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['seller'] });
  const quote = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/seller/prescriptions/{id}/quote', {
          params: { path: { id: r.id } },
          body: {
            lines: lines.map((l) => ({
              name: l.name.trim(),
              quantity: digits(l.quantity),
              unitPrice: digits(l.unitPrice),
              substitute: l.substitute,
            })),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      ),
    onSuccess: refresh,
  });
  const decline = useMutation({
    mutationFn: async (reason: string) =>
      unwrap(
        await api.POST('/v1/seller/prescriptions/{id}/decline', {
          params: { path: { id: r.id } },
          body: { reason },
        }),
      ),
    onSuccess: refresh,
  });
  const error = quote.error ?? decline.error;
  return (
    <Card highlight={r.status === 'requested'} testID={`seller-prescription-${r.status}`}>
      <View style={styles.row}>
        <Text style={[styles.title, styles.flex]}>
          {t.prescription.client(r.delivery.recipientName, r.delivery.zone)}
        </Text>
        <Badge label={t.prescription.status[r.status]} tone={open ? 'brand' : 'neutral'} />
      </View>
      <Text style={styles.muted}>{formatDateTime(r.createdAt)}</Text>
      <View style={styles.photos}>
        {r.photos.map((url) => (
          <Image key={url} source={{ uri: url }} style={styles.photo} resizeMode="cover" />
        ))}
      </View>
      {r.note ? <Text style={styles.body}>« {r.note} »</Text> : null}
      <View style={styles.row}>
        <MapPin color={colors.muted} size={14} />
        <Text style={[styles.muted, styles.flex]}>{r.delivery.landmark}</Text>
      </View>
      {r.quote && !open ? (
        <Text style={styles.title}>
          {t.prescription.total} : {formatXaf(r.quote.total)}
        </Text>
      ) : null}
      {r.declineReason ? (
        <Text style={styles.muted}>{t.prescription.declined(r.declineReason)}</Text>
      ) : null}
      {open ? (
        <>
          {lines.map((l, i) => (
            <View key={i} style={styles.line}>
              <View style={styles.between}>
                <Text style={styles.label}>{t.prescription.line(i + 1)}</Text>
                {lines.length > 1 ? (
                  <Pressable
                    onPress={() => setLines((all) => all.filter((_, j) => j !== i))}
                    accessibilityRole="button"
                  >
                    <Text style={styles.link}>{t.prescription.removeLine}</Text>
                  </Pressable>
                ) : null}
              </View>
              <Field
                label={t.prescription.lineName}
                value={l.name}
                onChangeText={(name) => update(i, { name })}
                maxLength={120}
                testID={`rx-line-name-${i}`}
              />
              <View style={styles.row}>
                <View style={styles.qty}>
                  <Field
                    label={t.prescription.lineQty}
                    value={l.quantity}
                    onChangeText={(quantity) => update(i, { quantity })}
                    keyboardType="number-pad"
                    testID={`rx-line-qty-${i}`}
                  />
                </View>
                <View style={styles.flex}>
                  <Field
                    label={t.prescription.linePrice}
                    value={l.unitPrice}
                    onChangeText={(unitPrice) => update(i, { unitPrice })}
                    keyboardType="number-pad"
                    testID={`rx-line-price-${i}`}
                  />
                </View>
              </View>
              <Chip
                label={t.prescription.lineSubstitute}
                selected={l.substitute}
                onPress={() => update(i, { substitute: !l.substitute })}
              />
            </View>
          ))}
          {lines.length < 20 ? (
            <Pressable
              style={styles.row}
              onPress={() =>
                setLines((all) => [
                  ...all,
                  { name: '', quantity: '1', unitPrice: '', substitute: false },
                ])
              }
              accessibilityRole="button"
              testID="rx-add-line"
            >
              <Plus color={colors.brand} size={16} />
              <Text style={styles.link}>{t.prescription.addLine}</Text>
            </Pressable>
          ) : null}
          <Field
            label={t.prescription.quoteNote}
            value={note}
            onChangeText={setNote}
            maxLength={500}
          />
          <ErrorText message={error ? errorMessage(error) : null} />
          <Button
            label={t.prescription.sendQuote(formatXaf(total))}
            onPress={() => quote.mutate()}
            disabled={!valid}
            loading={quote.isPending}
            testID="rx-send-quote"
          />
          <View style={styles.chips}>
            {t.prescription.declineReasons.map((reason) => (
              <Chip
                key={reason}
                label={`${t.prescription.decline} : ${reason.toLowerCase()}`}
                selected={false}
                onPress={() => decline.mutate(reason)}
              />
            ))}
          </View>
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex: { flex: 1 },
  qty: { width: 80 },
  title: { color: colors.text, fontWeight: '800', fontSize: font.body },
  body: { color: colors.text },
  label: { color: colors.muted, fontSize: font.small, fontWeight: '700' },
  link: { color: colors.brand, fontWeight: '700', fontSize: font.small },
  muted: { color: colors.muted, fontSize: font.small },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  photo: { width: 140, height: 180, borderRadius: radius.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: {
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
});
