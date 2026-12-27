import { t } from '../i18n/fr';

/** « / kg », « / régime »… après un prix, pour un produit vendu à l'unité du marché. */
export function perUnit(unit: string | null | undefined): string {
  return unit ? ` ${t.farm.perUnit(t.farm.unit[unit] ?? unit)}` : '';
}
