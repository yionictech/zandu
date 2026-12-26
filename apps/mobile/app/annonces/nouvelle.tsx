import { useQueryClient } from '@tanstack/react-query';
import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { pickImage, uploadImage } from '../../src/upload';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Card } from '../../src/ui/kit';
import { Loading, Screen } from '../../src/ui/Layout';
import type { Listing } from '../../src/ui/ListingCard';
import { PhotoStrip, type PhotoItem } from '../../src/ui/PhotoStrip';
import { Text } from '../../src/ui/Text';
import { ZonePicker } from '../../src/ui/ZonePicker';

const KINDS: Array<Listing['kind']> = ['item', 'housing', 'vehicle', 'job'];
type Photo = PhotoItem & { uploadId?: string };

/** Publier une petite annonce : genre, titre, description, prix, quartier, photos. */
export default function NewListingScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ready, user } = useSession();
  const [kind, setKind] = useState<Listing['kind']>('item');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [monthly, setMonthly] = useState(false);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!ready) return <Loading />;
  if (!user)
    return <Redirect href={{ pathname: '/connexion', params: { next: '/annonces/nouvelle' } }} />;

  const patch = (key: string, change: Partial<Photo>) =>
    setPhotos((list) => list.map((p) => (p.key === key ? { ...p, ...change } : p)));
  const send = async (photo: Photo) => {
    patch(photo.key, { state: 'uploading' });
    try {
      const uploadId = await uploadImage('listing_photo', { uri: photo.uri });
      patch(photo.key, { state: 'ready', uploadId });
    } catch {
      patch(photo.key, { state: 'failed' });
    }
  };
  const add = async (source: 'camera' | 'library') => {
    const image = await pickImage(source).catch(() => null);
    if (!image) return;
    const photo: Photo = { key: `${Date.now()}`, uri: image.uri, state: 'uploading' };
    setPhotos((list) => [...list, photo]);
    void send(photo);
  };

  const amount = Number(price.replace(/\D/g, '') || 0);
  const valid =
    title.trim().length >= 5 &&
    description.trim().length >= 10 &&
    !!zoneId &&
    photos.every((p) => p.state === 'ready');

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = unwrap(
        await api.POST('/v1/listings', {
          body: {
            kind,
            title: title.trim(),
            description: description.trim(),
            ...(amount ? { price: amount } : {}),
            pricePeriod: monthly ? 'month' : 'once',
            zoneId: zoneId!,
            photoUploadIds: photos.map((p) => p.uploadId!),
          },
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ['listings'] });
      router.replace(`/annonces/${created.id}`);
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
            label={t.listings.send}
            onPress={() => void submit()}
            disabled={!valid}
            loading={busy}
            testID="listing-send"
          />
        </>
      }
    >
      <Card>
        <Text style={styles.cardTitle}>{t.listings.kind}</Text>
        <View style={styles.wrap}>
          {KINDS.map((k) => (
            <Chip
              key={k}
              label={t.listings.kinds[k]}
              selected={kind === k}
              onPress={() => {
                setKind(k);
                setMonthly(k === 'housing' || k === 'job');
              }}
              testID={`listing-new-kind-${k}`}
            />
          ))}
        </View>
        <Field
          label={t.listings.titleLabel}
          value={title}
          onChangeText={setTitle}
          placeholder={t.listings.titlePlaceholder}
          maxLength={120}
          testID="listing-new-title"
        />
        <Field
          label={t.listings.description}
          value={description}
          onChangeText={setDescription}
          placeholder={t.listings.descriptionPlaceholder}
          multiline
          maxLength={3000}
          testID="listing-new-description"
        />
      </Card>
      <Card>
        <Field
          label={t.listings.priceLabel(kind)}
          value={price}
          onChangeText={setPrice}
          keyboardType="number-pad"
          testID="listing-new-price"
        />
        <View style={styles.wrap}>
          <Chip label={t.listings.once} selected={!monthly} onPress={() => setMonthly(false)} />
          <Chip
            label={t.listings.monthly}
            selected={monthly}
            onPress={() => setMonthly(true)}
            testID="listing-new-monthly"
          />
        </View>
        <Text style={styles.muted}>{t.listings.priceHint}</Text>
      </Card>
      <Card>
        <ZonePicker
          label={t.listings.zone}
          value={zoneId}
          onChange={setZoneId}
          testPrefix="listing-new-zone"
        />
      </Card>
      <Card>
        <Text style={styles.cardTitle}>{t.listings.photos}</Text>
        <PhotoStrip
          photos={photos}
          max={6}
          onAdd={(source) => void add(source)}
          onRemove={(key) => setPhotos((list) => list.filter((p) => p.key !== key))}
          onRetry={(key) => {
            const photo = photos.find((p) => p.key === key);
            if (photo) void send(photo);
          }}
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
