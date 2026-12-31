import { useQuery } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, ShieldCheck, X } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { displayPhone } from '../../src/format';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, radius, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';
import { pickImage, uploadImage, type LocalImage } from '../../src/upload';
import { ZonePicker } from '../../src/ui/ZonePicker';

const MAX_PHOTOS = 3;

/** Envoyer une ordonnance : pharmacie, photos, adresse de livraison. */
export default function NewPrescriptionScreen() {
  const { pharmacyId } = useLocalSearchParams<{ pharmacyId?: string }>();
  const router = useRouter();
  const { ready, user } = useSession();
  const [pharmacy, setPharmacy] = useState<string | null>(pharmacyId ?? null);
  const [photos, setPhotos] = useState<LocalImage[]>([]);
  const [note, setNote] = useState('');
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [name, setName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user ? displayPhone(user.phone) : '');
  const [landmark, setLandmark] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pharmacies = useQuery({
    queryKey: ['pharmacies'],
    queryFn: async () => unwrap(await api.GET('/v1/pharmacies')).items,
  });

  if (!ready) return <Loading />;
  if (!user)
    return (
      <Redirect href={{ pathname: '/connexion', params: { next: '/ordonnances/nouvelle' } }} />
    );
  if (pharmacies.isPending) return <Loading />;
  if (pharmacies.isError)
    return (
      <Failure message={errorMessage(pharmacies.error)} onRetry={() => void pharmacies.refetch()} />
    );
  const valid =
    !!pharmacy &&
    photos.length > 0 &&
    !!zoneId &&
    name.trim().length >= 2 &&
    phone.trim().length >= 6 &&
    landmark.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const photoUploadIds: string[] = [];
      for (const photo of photos)
        photoUploadIds.push(await uploadImage('prescription_photo', photo));
      unwrap(
        await api.POST('/v1/prescriptions', {
          body: {
            pharmacyId: pharmacy!,
            photoUploadIds,
            ...(note.trim() ? { note: note.trim() } : {}),
            delivery: {
              zoneId: zoneId!,
              recipientName: name.trim(),
              phone: phone.trim(),
              landmark: landmark.trim(),
            },
          },
        }),
      );
      router.replace({ pathname: '/ordonnances', params: { sent: '1' } });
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
            label={t.prescription.send}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="prescription-send"
          />
        </>
      }
    >
      <Note icon={ShieldCheck}>{t.prescription.rules}</Note>
      <Text style={styles.label}>{t.prescription.pharmacy}</Text>
      {pharmacies.data.length === 0 ? (
        <Text style={styles.muted}>{t.prescription.noPharmacy}</Text>
      ) : null}
      <View style={styles.chips}>
        {pharmacies.data.map((p) => (
          <Chip
            key={p.id}
            label={`${p.shopName} · ${p.zone}${p.onDuty ? ` · ${t.pharmacy.onDuty}` : ''}`}
            selected={pharmacy === p.id}
            onPress={() => setPharmacy(p.id)}
            testID={`prescription-pharmacy-${p.id}`}
          />
        ))}
      </View>

      <Text style={styles.label}>{t.prescription.photos}</Text>
      <View style={styles.photoRow}>
        {photos.map((photo) => (
          <Pressable
            key={photo.uri}
            onPress={() => setPhotos((list) => list.filter((x) => x !== photo))}
            accessibilityRole="button"
            accessibilityLabel={t.prescription.removePhoto}
          >
            <Image source={{ uri: photo.uri }} style={styles.thumb} />
            <View style={styles.remove}>
              <X color={colors.onBrand} size={12} />
            </View>
          </Pressable>
        ))}
        {photos.length < MAX_PHOTOS ? (
          <Pressable
            style={styles.addPhoto}
            onPress={() =>
              void pickImage('camera')
                .then((x) => x && setPhotos((list) => [...list, x]))
                .catch(() => undefined)
            }
            accessibilityRole="button"
            testID="prescription-add-photo"
          >
            <Camera color={colors.text} size={18} strokeWidth={1.8} />
            <Text style={styles.addPhotoText}>{t.prescription.addPhoto}</Text>
          </Pressable>
        ) : null}
      </View>
      <Field
        label={t.prescription.note}
        value={note}
        onChangeText={setNote}
        placeholder={t.prescription.notePlaceholder}
        maxLength={500}
        testID="prescription-note"
      />
      <ZonePicker
        label={t.prescription.zone}
        value={zoneId}
        onChange={setZoneId}
        testPrefix="prescription-zone"
      />
      <Field
        label={t.prescription.recipient}
        value={name}
        onChangeText={setName}
        maxLength={80}
        testID="prescription-name"
      />
      <Field
        label={t.prescription.phone}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        testID="prescription-phone"
      />
      <Field
        label={t.prescription.landmark}
        value={landmark}
        onChangeText={setLandmark}
        placeholder={t.checkout.landmarkPlaceholder}
        maxLength={300}
        testID="prescription-landmark"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.muted, fontSize: font.small, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: font.small },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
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
