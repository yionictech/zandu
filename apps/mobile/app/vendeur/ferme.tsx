import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FARM } from '@zandu/domain';
import { useRouter } from 'expo-router';
import { CheckCircle2, Sprout } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Chip, ErrorText, Field } from '../../src/ui/Form';
import { Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { RequireRole } from '../../src/ui/RequireRole';

type Crop = (typeof FARM.crops)[number];
type Profile = {
  village: string;
  department: string;
  crops: Crop[];
  market: string;
  marketDays: number[];
  about: string;
};

/** Producteur agricole : sa fiche (village, productions, jours de marché). */
export default function FarmProfileScreen() {
  return (
    <RequireRole role="seller">
      <FarmProfile />
    </RequireRole>
  );
}

function FarmProfile() {
  const farm = useQuery({
    queryKey: ['seller', 'farm'],
    queryFn: async () => unwrap(await api.GET('/v1/seller/farm')),
  });
  if (farm.isPending) return <Loading />;
  if (farm.isError)
    return <Failure message={errorMessage(farm.error)} onRetry={() => void farm.refetch()} />;
  return <Form profile={farm.data.profile} />;
}

function Form({ profile }: { profile: Profile | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [village, setVillage] = useState(profile?.village ?? '');
  const [department, setDepartment] = useState(profile?.department ?? '');
  const [crops, setCrops] = useState<Crop[]>(profile?.crops ?? []);
  const [market, setMarket] = useState(profile?.market ?? '');
  const [days, setDays] = useState<number[]>(profile?.marketDays ?? []);
  const [about, setAbout] = useState(profile?.about ?? '');
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [village, department, crops, market, days, about]);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/seller/farm', {
          body: {
            village: village.trim(),
            department: department.trim(),
            crops,
            market: market.trim(),
            marketDays: days,
            about: about.trim(),
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['seller', 'farm'] });
      setSaved(true);
    },
  });
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <Screen
      footer={
        <>
          <ErrorText message={save.error ? errorMessage(save.error) : null} />
          <Button
            label={t.farm.save}
            onPress={() => save.mutate()}
            disabled={village.trim().length < 2 || crops.length === 0}
            loading={save.isPending}
            testID="farm-save"
          />
        </>
      }
    >
      {saved ? (
        <Note icon={CheckCircle2} tone="brand">
          {t.farm.saved}
        </Note>
      ) : null}
      <Eyebrow>{t.farm.profile}</Eyebrow>
      <Field
        label={t.farm.village}
        value={village}
        onChangeText={setVillage}
        maxLength={100}
        testID="farm-village"
      />
      <Field
        label={t.farm.department}
        value={department}
        onChangeText={setDepartment}
        maxLength={100}
      />
      <Eyebrow>{t.farm.crops}</Eyebrow>
      <View style={styles.wrap}>
        {FARM.crops.map((c) => (
          <Chip
            key={c}
            label={t.farm.crop[c]!}
            selected={crops.includes(c)}
            onPress={() =>
              setCrops((x) => (x.includes(c) || x.length < FARM.maxCrops ? toggle(x, c) : x))
            }
            testID={`farm-profile-crop-${c}`}
          />
        ))}
      </View>
      <Field label={t.farm.market} value={market} onChangeText={setMarket} maxLength={100} />
      <Eyebrow>{t.farm.days}</Eyebrow>
      <View style={styles.wrap}>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <Chip
            key={d}
            label={t.farm.weekday[d]!}
            selected={days.includes(d)}
            onPress={() => setDays((x) => toggle(x, d).sort())}
          />
        ))}
      </View>
      <Field
        label={t.farm.about}
        value={about}
        onChangeText={setAbout}
        multiline
        maxLength={1000}
      />
      <Card>
        <Note icon={Sprout}>{t.farm.sellHint}</Note>
        <Button
          label={t.farm.addProduct}
          variant="secondary"
          onPress={() => router.push('/vendeur/produit/nouveau')}
          testID="farm-add-product"
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
