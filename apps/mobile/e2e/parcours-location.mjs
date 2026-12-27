/**
 * Location de voitures dans la démonstration locale (sans serveur) : l'acheteuse loue une
 * berline avec chauffeur à partir d'aujourd'hui pour deux jours et paie ; le loueur remet les
 * clés contre le code de la cliente, puis confirme le retour du véhicule.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-location node e2e/parcours-location.mjs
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

// 1. Accueil › Location de voitures : aujourd'hui, deux jours, avec chauffeur
await as('buyer', '/');
await page.getByTestId('service-location').click();
await page.getByTestId('vehicle-Berline climatisée').waitFor();
await page.getByLabel('Jours : plus un').click();
await page.getByTestId('rental-driver').click();
await sleep(600);
await shot('01-location-recherche');
await page.getByTestId('vehicle-Berline climatisée').click();
await page.getByTestId('rental-total').waitFor();
await sleep(300);
const total = await page.getByTestId('rental-total').textContent();
if (!/80\s?000/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-location-vehicule');
await page.getByTestId('rental-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('rental-card').waitFor();
const orderId = page.url().split('/').pop();
await page.getByTestId('parcel-read-recipient-code').click();
const code = (await page.getByTestId('parcel-recipient-code').textContent()).match(/(\d{6})/)[1];
await shot('03-location-confirmee');

// 2. Le loueur remet les clés contre le code, puis confirme le retour
await as('rental', '/vendeur/location');
await page.getByTestId('agency-rental').first().waitFor();
await shot('04-location-loueur');
await page.getByTestId('agency-rental').first().click();
await page.getByTestId('seller-rental-card').waitFor();
await page.getByTestId('seller-job-code').click();
await page.keyboard.type(code);
await sleep(300);
await shot('05-location-cles');
await page.getByTestId('seller-job-confirm').click();
await page.getByTestId('seller-rental-return').waitFor({ timeout: 10_000 });
await page.getByTestId('seller-rental-return').click();
await page.getByTestId('seller-rental-return').waitFor({ state: 'detached', timeout: 10_000 });

// 3. La cliente voit le véhicule rendu et peut confirmer
await as('buyer', `/commande/${orderId}`);
await page.getByTestId('rental-card').getByText('Véhicule rendu').waitFor({ timeout: 15_000 });
await shot('06-location-rendue');
await page.getByTestId('order-confirm').click();
await page
  .getByTestId('order-status')
  .getByText(/TERMIN/)
  .waitFor({ timeout: 10_000 });

await browser.close();
console.log('Parcours location de voitures : OK (sans serveur)');
