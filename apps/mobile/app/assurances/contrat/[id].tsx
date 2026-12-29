import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { AlertTriangle, Camera, CheckCircle2, ShieldCheck, X } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../../src/api';
import { formatXaf } from '../../../src/format';
import { t } from '../../../src/i18n/fr';
import { dayLabel, policyTone } from '../../../src/insurance';
import { useSession } from '../../../src/session';
import { colors, font, radius, space } from '../../../src/theme';
import { Button } from '../../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../../src/ui/Form';
import { Badge, Card, Eyebrow, Note } from '../../../src/ui/kit';
import { Failure, Loading, Screen } from '../../../src/ui/Layout';
import { Text } from '../../../src/ui/Text';
import { pickImage, uploadImage, type LocalImage } from '../../../src/upload';

const load = async () => unwrap(await api.GET('/v1/insurance/policies')).items;
type Policy = Awaited<ReturnType<typeof load>>[number];
const today = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);

/** Mon contrat : attestation, payer d'avance, déclarer un sinistre, résilier. */
export default function PolicyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ready, user } = useSession();
  const list = useQuery({ queryKey: ['insurance', 'mine'], enabled: !!user, queryFn: load });
  if (!ready) return <Loading />;
  if (!user)
    return (
      <Redirect href={{ pathname: '/connexion', params: { next: `/assurances/contrat/${id}` } }} />
    );
  if (list.isPending) return <Loading />;
  if (list.isError)
    return <Failure message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const p = list.data.find((x) => x.id === id);
  if (!p) return <Failure message={t.insurance.title} onRetry={() => void list.refetch()} />;
  return <Policy key={p.id} policy={p} />;
}

function Row({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View style={styles.between}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.value} testID={testID}>
        {value}
      </Text>
    </View>
  );
}

function Policy({ policy: p }: { policy: Policy }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['insurance', 'mine'] });
  const [months, setMonths] = useState(1);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [sent, setSent] = useState(false);
  const [photos, setPhotos] = useState<LocalImage[]>([]);
  const open = p.state === 'active' || p.state === 'grace' || p.state === 'pending';
  const renew = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/insurance/policies/{id}/premiums', {
          params: { path: { id: p.id } },
          body: { months: months as 1 | 3 | 6 | 12 },
        }),
      ),
    onSuccess: (r) => router.push(`/paiement/${r.checkoutId}`),
  });
  const claim = useMutation({
    mutationFn: async () => {
      // Les photos partent d'abord : la déclaration les rattache (l'assureur les voit).
      const photoUploadIds: string[] = [];
      for (const photo of photos) photoUploadIds.push(await uploadImage('claim_photo', photo));
      return unwrap(
        await api.POST('/v1/insurance/policies/{id}/claims', {
          params: { path: { id: p.id } },
          body: {
            occurredOn: date.trim(),
            description: description.trim(),
            amount: Number(amount.replace(/\D/g, '')),
            photoUploadIds,
          },
        }),
      );
    },
    onSuccess: () => {
      setSent(true);
      setDescription('');
      setAmount('');
      setPhotos([]);
      refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/insurance/policies/{id}/cancel', { params: { path: { id: p.id } } }),
      ),
    onSuccess: refresh,
  });
  return (
    <Screen>
      <Card highlight={p.state === 'active'} testID="insurance-certificate">
        <View style={styles.between}>
          <View style={styles.inline}>
            <ShieldCheck color={colors.brand} size={22} />
            <Text style={styles.headline}>{p.plan.name}</Text>
          </View>
          <Badge label={t.insurance.state[p.state]!} tone={policyTone(p.state)} />
        </View>
        <Eyebrow>{t.insurance.certificate}</Eyebrow>
        <Row
          label={t.insurance.certificateNo}
          value={p.certificateNumber ?? '—'}
          testID="insurance-certificate-no"
        />
        <Row label={t.insurance.insured} value={p.insuredName} />
        {p.detail ? <Row label={p.plan.detailLabel ?? ''} value={p.detail} /> : null}
        {p.coveredFrom ? (
          <Row label={t.insurance.coveredFrom} value={dayLabel(p.coveredFrom)} />
        ) : null}
        {p.paidUntil ? <Row label={t.insurance.validUntil} value={dayLabel(p.paidUntil)} /> : null}
        <Text style={styles.muted}>{t.insurance.insurer(p.insurer)}</Text>
      </Card>
      {p.state === 'grace' ? (
        <Note icon={AlertTriangle} tone="danger">
          {t.insurance.graceNote(15)}
        </Note>
      ) : null}

      {open ? (
        <Card>
          <Text style={styles.cardTitle}>{t.insurance.renew}</Text>
          <View style={styles.row}>
            {[1, 3, 6, 12].map((m) => (
              <Chip
                key={m}
                label={t.insurance.monthsLabel(m)}
                selected={months === m}
                onPress={() => setMonths(m)}
                testID={`renew-months-${m}`}
              />
            ))}
          </View>
          <ErrorText message={renew.error ? errorMessage(renew.error) : null} />
          <Button
            label={t.insurance.pay(formatXaf(p.plan.monthly * months))}
            onPress={() => renew.mutate()}
            loading={renew.isPending}
            testID="insurance-renew"
          />
        </Card>
      ) : null}

      {p.coveredFrom && p.state !== 'cancelled' && p.state !== 'lapsed' ? (
        <Card>
          <Text style={styles.cardTitle}>{t.insurance.claim}</Text>
          {sent ? (
            <Note icon={CheckCircle2} tone="brand">
              {t.insurance.claimSent}
            </Note>
          ) : null}
          <Field
            label={t.insurance.claimDate}
            value={date}
            onChangeText={setDate}
            testID="claim-date"
          />
          <Field
            label={t.insurance.claimAmount}
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
            testID="claim-amount"
          />
          <Field
            label={t.insurance.claimDescription}
            value={description}
            onChangeText={setDescription}
            multiline
            maxLength={1000}
            testID="claim-description"
          />
          <Text style={styles.muted}>{t.insurance.claimPhotos}</Text>
          <View style={styles.photoRow}>
            {photos.map((photo) => (
              <Pressable
                key={photo.uri}
                onPress={() => setPhotos((list) => list.filter((x) => x !== photo))}
                accessibilityRole="button"
                accessibilityLabel={t.insurance.removePhoto}
              >
                <Image source={{ uri: photo.uri }} style={styles.thumb} />
                <View style={styles.remove}>
                  <X color={colors.onBrand} size={12} />
                </View>
              </Pressable>
            ))}
            {photos.length < 4 ? (
              <Pressable
                style={styles.addPhoto}
                onPress={() =>
                  void pickImage('camera')
                    .then((x) => x && setPhotos((list) => [...list, x]))
                    .catch(() => undefined)
                }
                accessibilityRole="button"
                testID="claim-add-photo"
              >
                <Camera color={colors.text} size={18} strokeWidth={1.8} />
                <Text style={styles.addPhotoText}>{t.insurance.addPhoto}</Text>
              </Pressable>
            ) : null}
          </View>
          <ErrorText message={claim.error ? errorMessage(claim.error) : null} />
          <Button
            label={t.insurance.claimSend}
            variant="secondary"
            onPress={() => {
              setSent(false);
              claim.mutate();
            }}
            disabled={description.trim().length < 10 || !amount.trim()}
            loading={claim.isPending}
            testID="claim-send"
          />
        </Card>
      ) : null}

      {p.claims.length ? <Eyebrow>{t.insurance.claims}</Eyebrow> : null}
      {p.claims.map((c) => (
        <Card key={c.id} testID="claim">
          <View style={styles.between}>
            <Text style={styles.value}>
              {dayLabel(c.occurredOn)} · {formatXaf(c.amount)}
            </Text>
            <Badge
              label={t.insurance.claimStatus[c.status]!}
              tone={
                c.status === 'accepted' || c.status === 'paid'
                  ? 'brand'
                  : c.status === 'rejected'
                    ? 'danger'
                    : 'waiting'
              }
            />
          </View>
          <Text style={styles.muted}>{c.description}</Text>
          {c.photos.length ? (
            <View style={styles.photoRow}>
              {c.photos.map((url) => (
                <Image key={url} source={{ uri: url }} style={styles.thumb} />
              ))}
            </View>
          ) : null}
          {c.approvedAmount ? (
            <Text style={styles.value} testID="claim-approved">
              {t.insurance.approved(formatXaf(c.approvedAmount))}
            </Text>
          ) : null}
          {c.decisionNote ? (
            <Text style={styles.muted}>{t.insurance.insurerSays(c.decisionNote)}</Text>
          ) : null}
          {c.paidAt ? (
            <Text style={styles.muted}>
              {t.insurance.paidOn(dayLabel(c.paidAt.slice(0, 10)), c.payoutReference ?? '')}
            </Text>
          ) : null}
        </Card>
      ))}

      {p.state !== 'cancelled' ? (
        <>
          <Text style={styles.muted}>{t.insurance.cancelNote}</Text>
          <ErrorText message={cancel.error ? errorMessage(cancel.error) : null} />
          <Button
            label={t.insurance.cancel}
            variant="ghost"
            onPress={() => cancel.mutate()}
            loading={cancel.isPending}
            testID="insurance-cancel"
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  headline: { color: colors.text, fontWeight: '800', fontSize: font.headline, flexShrink: 1 },
  cardTitle: { color: colors.text, fontWeight: '700', fontSize: font.body },
  value: { color: colors.text, fontWeight: '700', fontSize: font.body, flexShrink: 1 },
  muted: { color: colors.muted, fontSize: font.small },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  thumb: { width: 64, height: 64, borderRadius: radius.md },
  remove: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.danger,
  },
  addPhoto: {
    flex: 1,
    minWidth: 120,
    minHeight: 64,
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.faint,
  },
  addPhotoText: { color: colors.text, fontWeight: '600', fontSize: font.small },
});
