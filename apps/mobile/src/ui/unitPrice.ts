import { unitPriceInPack } from '@zandu/domain';
import { formatXaf } from '../format';
import { t } from '../i18n/fr';

/** « / kg », « / régime »… après un prix, pour un produit vendu à l'unité du marché. */
export function perUnit(unit: string | null | undefined): string {
  return unit ? ` ${t.farm.perUnit(t.farm.unit[unit] ?? unit)}` : '';
}

/** Grossiste : « Carton de 24 · 400 FCFA l'unité · min. 2 », ou null pour un produit à l'unité. */
export function packLabel(
  product: { price: number; packSize?: number | null; minQuantity?: number },
  withUnitPrice = true,
): string | null {
  const min = product.minQuantity ?? 1;
  if (!product.packSize && min <= 1) return null;
  const unit = unitPriceInPack(product.price, product.packSize ?? null);
  return [
    product.packSize ? t.wholesale.pack(product.packSize) : null,
    withUnitPrice && unit ? t.wholesale.unitPrice(formatXaf(unit)) : null,
    min > 1 ? t.wholesale.min(min) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
