/**
 * Pharmacies de garde dans la démonstration locale (sans serveur) : l'acheteuse voit la
 * pharmacie de garde en tête, ouvre ses produits sans ordonnance ; la pharmacienne déclare
 * une garde du dimanche, la voit dans sa liste, puis la supprime.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-pharmacies node e2e/parcours-pharmacies.mjs
 */
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
const as = async (role, path) => {
  await page.goto(`${WEB}/compte`);
  await page.getByTestId(`demo-${role}`).last().click();
  await sleep(500);
  if (path) await page.goto(`${WEB}${path}`);
};

// 1. La liste : une pharmacie de garde (relais de nuit 19 h → 8 h) ou ouverte, en tête
await as('buyer', '/');
await page.getByTestId('service-pharmacies').click();
const first = page.getByTestId(/^pharmacy-[0-9a-f-]{36}$/).first();
await first.waitFor();
await sleep(400);
await shot('01-pharmacies-liste');

// 2. Ses produits sans ordonnance
await first.click();
await page.getByText('Produits sans ordonnance', { exact: true }).waitFor();
await page.getByText('Sels de réhydratation orale (SRO), 10 sachets').last().waitFor();
await sleep(400);
await shot('02-pharmacie-produits');

// 3. La pharmacienne déclare une garde dans six jours, puis la supprime
await as('pharmacy', '/vendeur/gardes');
await page.getByTestId('duty-declare').waitFor();
const before = await page.getByTestId('duty').count();
await page.getByTestId('duty-day-6').click();
await page.getByTestId('duty-from').fill('08:00');
await page.getByTestId('duty-to').fill('20:00');
await page.getByTestId('duty-declare').click();
await page.waitForFunction(
  (n) => document.querySelectorAll('[data-testid="duty"]').length === n + 1,
  before,
);
await sleep(300);
await shot('03-gardes-declaree');
// Même créneau une seconde fois : chevauchement refusé.
await page.getByTestId('duty-declare').click();
await page.getByText('chevauche', { exact: false }).waitFor();
await page.getByTestId('duty-remove').last().click();
await page.waitForFunction(
  (n) => document.querySelectorAll('[data-testid="duty"]').length === n,
  before,
);

await browser.close();
console.log('Parcours pharmacies de garde : OK (sans serveur)');
