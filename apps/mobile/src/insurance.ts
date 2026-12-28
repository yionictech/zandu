/** Couleur du badge d'un contrat d'assurance. */
export const policyTone = (state: string) =>
  state === 'active' ? 'brand' : state === 'grace' || state === 'pending' ? 'waiting' : 'danger';

/** « 2027-01-15 » → « 15/01/2027 ». */
export const dayLabel = (date: string) => date.split('-').reverse().join('/');
