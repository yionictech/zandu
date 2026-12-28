/**
 * Covoiturage entre villes dans la démonstration locale (sans serveur) : l'acheteuse cherche
 * une voiture Pointe-Noire → Dolisie demain (conducteur vérifié, 3 places), prend une place,
 * paie, voit son code ; le conducteur saisit le code au départ, puis propose un trajet.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-covoiturage node e2e/parcours-covoiturage.mjs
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

// 1. Accueil › Covoiturage : Pointe-Noire → Dolisie, demain
await as('buyer', '/');
await page.getByTestId('service-covoiturage').click();
await page.getByTestId('bus-from-Pointe-Noire').click();
await page.getByTestId('bus-to-Dolisie').click();
await page.getByTestId('bus-day-1').click();
const first = page.getByTestId(/^bus-trip-/).first();
await first.waitFor();
await page.getByText('Arsène · covoiturage', { exact: false }).first().waitFor();
await sleep(400);
await shot('01-covoiturage-voitures');

// 2. Le trajet : conducteur vérifié, une place payée par Mobile Money, le code
await first.click();
await page.getByText('Conducteur vérifié : pièce et permis').waitFor();
await sleep(300);
await shot('02-covoiturage-trajet');
await page.getByTestId('bus-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('ticket-code').first().waitFor();
const code = (await page.getByTestId('ticket-code').first().textContent()).trim();
await sleep(400);
await shot('03-covoiturage-code');

// 3. Le conducteur saisit le code au départ
await as('driver', '/vendeur/bus');
await page.getByTestId('company-trip').filter({ hasText: '1/3' }).first().click();
await page.getByTestId('board-code').fill(code);
await page.getByTestId('board-submit').click();
await page.getByText('embarqué(e)', { exact: false }).waitFor();
await sleep(300);
await shot('04-conducteur-depart');

// 4. Il propose un trajet : 8 places, refusé (7 au plus) ; puis 3 places
await page.goto(`${WEB}/vendeur/bus`);
await page.getByTestId('company-new-trip').click();
await page.getByTestId('trip-seats').fill('8');
await page.getByTestId('trip-point').fill('Rond-point Lumumba');
await page.getByTestId('trip-publish').click();
await page.getByText('Entre 1 et 7 places').waitFor();
await page.getByTestId('trip-seats').fill('3');
await page.getByTestId('trip-publish').click();
await page.getByTestId('company-new-trip').waitFor();
await sleep(300);
await shot('05-conducteur-trajet-publie');

await browser.close();
console.log('Parcours covoiturage : OK (sans serveur)');
