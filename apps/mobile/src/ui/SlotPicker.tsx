import { StyleSheet, View } from 'react-native';
import { t } from '../i18n/fr';
import { space } from '../theme';
import { Chip } from './Form';

const HOURS = [8, 10, 12, 14, 16, 18];

/** Brazzaville est à UTC+1 toute l'année : jour (0 à 2) et heure locale -> instant ISO. */
export function slotIso(day: number, hour: number, now = new Date()): string {
  const local = new Date(now.getTime() + 3_600_000);
  const d = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() + day,
    hour - 1,
  );
  return new Date(d).toISOString();
}

/** Choix d'un créneau : aujourd'hui, demain ou après-demain, à une heure ronde. */
export function SlotPicker({
  day,
  hour,
  onChange,
  testPrefix,
}: {
  day: number;
  hour: number | null;
  onChange: (day: number, hour: number) => void;
  testPrefix: string;
}) {
  const localHour = new Date(Date.now() + 3_600_000).getUTCHours();
  return (
    <>
      <View style={styles.wrap}>
        {t.booking.days.map((label, i) => (
          <Chip
            key={label}
            label={label}
            selected={day === i}
            onPress={() => onChange(i, hour ?? HOURS[0]!)}
            testID={`${testPrefix}-day-${i}`}
          />
        ))}
      </View>
      <View style={styles.wrap}>
        {HOURS.filter((h) => day > 0 || h > localHour).map((h) => (
          <Chip
            key={h}
            label={`${h} h`}
            selected={hour === h}
            onPress={() => onChange(day, h)}
            testID={`${testPrefix}-hour-${h}`}
          />
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
