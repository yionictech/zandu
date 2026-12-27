import { congoDate } from '@zandu/domain';

const label = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** Date de Brazzaville dans `days` jours (AAAA-MM-JJ). */
export const dayFromToday = (days: number, now = new Date()) =>
  congoDate(new Date(now.getTime() + days * 86_400_000));

/** Date décalée de `n` jours. */
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** « sam. 12 janv. » pour une date AAAA-MM-JJ. */
export const formatDay = (date: string) => label.format(new Date(`${date}T12:00:00Z`));
