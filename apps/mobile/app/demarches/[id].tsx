import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Circle, Info, MapPin } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { api, errorMessage, unwrap } from '../../src/api';
import { t } from '../../src/i18n/fr';
import { useSession } from '../../src/session';
import { colors, font, space } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { ErrorText } from '../../src/ui/Form';
import { Card, Eyebrow, Note } from '../../src/ui/kit';
import { Failure, Loading, Screen } from '../../src/ui/Layout';
import { Text } from '../../src/ui/Text';

/** Une démarche du guide : où aller, pièces, conseil ; « Suivre ce dossier ». */
export default function ProcedureScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const guide = useQuery({
    queryKey: ['procedures', 'guide', id],
    queryFn: async () =>
      unwrap(await api.GET('/v1/procedures/{id}', { params: { path: { id: id! } } })),
  });
  const mine = useQuery({
    queryKey: ['procedures', 'mine'],
    enabled: !!user,
    queryFn: async () => unwrap(await api.GET('/v1/me/procedures')).items,
  });
  const start = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/v1/me/procedures', { body: { procedureId: id! } })),
    onSuccess: (d) => {
      void queryClient.invalidateQueries({ queryKey: ['procedures', 'mine'] });
      router.replace(`/demarches/dossier/${d.id}`);
    },
  });
  if (guide.isPending) return <Loading />;
  if (guide.isError)
    return <Failure message={errorMessage(guide.error)} onRetry={() => void guide.refetch()} />;
  const g = guide.data;
  const existing = mine.data?.find((d) => d.procedure.id === g.id && d.status === 'open');
  return (
    <Screen
      footer={
        <>
          <ErrorText message={start.error ? errorMessage(start.error) : null} />
          <Button
            label={existing ? t.procedures.open : t.procedures.start}
            onPress={() =>
              !user
                ? router.push({ pathname: '/connexion', params: { next: `/demarches/${g.id}` } })
                : existing
                  ? router.push(`/demarches/dossier/${existing.id}`)
                  : start.mutate()
            }
            loading={start.isPending}
            testID="procedure-start"
          />
        </>
      }
    >
      <Text style={styles.headline}>{g.title}</Text>
      <Card>
        <Eyebrow>{t.procedures.office}</Eyebrow>
        <View style={styles.inline}>
          <MapPin color={colors.muted} size={16} />
          <Text style={styles.body}>{g.office}</Text>
        </View>
      </Card>
      <Card>
        <Eyebrow>{t.procedures.pieces}</Eyebrow>
        {g.pieces.map((p) => (
          <View key={p} style={styles.inline}>
            <Circle color={colors.muted} size={14} />
            <Text style={styles.body}>{p}</Text>
          </View>
        ))}
      </Card>
      <Note icon={Info}>
        {t.procedures.tips} : {g.tips}
      </Note>
      <Text style={styles.muted}>{t.procedures.disclaimer}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headline: { color: colors.text, fontWeight: '800', fontSize: font.title },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  body: { color: colors.text, fontSize: font.body, flexShrink: 1 },
  muted: { color: colors.muted, fontSize: font.small },
});
