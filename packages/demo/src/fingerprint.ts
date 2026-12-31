import type { DemoState } from './state.js';

/** À augmenter quand les données de départ changent sans changer de forme (photos, textes). */
export const SEED_REVISION = 12;

/**
 * Empreinte des données de départ (calculée sur une démonstration neuve) : listes présentes,
 * boutiques, comptes et produits.
 * Une démonstration enregistrée par une version plus ancienne de l'application (autre empreinte)
 * n'est pas relue : elle repart de zéro, au lieu de planter sur une liste qui n'existait pas.
 */
export function demoFingerprint(fresh: DemoState): string {
  const keys = Object.keys(fresh)
    .filter((k) => k !== 'fingerprint')
    .sort()
    .join(',');
  const shops = fresh.shops
    .map((s) => s.slug)
    .sort()
    .join(',');
  return [SEED_REVISION, keys, shops, fresh.users.length, fresh.products.length].join('|');
}

/** Nouvelle démonstration, marquée de son empreinte. */
export function stampDemo(fresh: DemoState): DemoState {
  return Object.assign(fresh, { fingerprint: demoFingerprint(fresh) });
}

/** La démonstration enregistrée, si elle vient de la même version des données ; sinon null. */
export function reusableDemo(saved: unknown, fresh: DemoState): DemoState | null {
  if (!saved || typeof saved !== 'object') return null;
  const s = saved as DemoState & { fingerprint?: string };
  if (s.version !== 1 || s.fingerprint !== demoFingerprint(fresh)) return null;
  return s;
}
