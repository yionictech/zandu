/**
 * Hôtels et maisons d'hôtes dans la démonstration locale (sans serveur) : l'acheteuse cherche
 * une chambre pour ce soir (deux nuits), réserve à la Maison d'hôtes Les Manguiers et paie ;
 * l'hôtesse voit la réservation et confirme l'arrivée avec le code reçu par la cliente.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-hotels node e2e/parcours-hotels.mjs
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

// 1. Accueil › Hôtels : ce soir, deux nuits, deux personnes
await as('buyer', '/');
await page.getByTestId('service-hotels').click();
await page.getByTestId('hotel-demo-hotel').waitFor();
await page.getByLabel('Nuits : plus un').click();
await sleep(600);
await shot('01-hotels-recherche');
await page.getByTestId('hotel-demo-hotel').click();
await page.getByTestId('stay-room-Chambre double').waitFor();
await page.getByTestId('stay-room-Chambre double').click();
await sleep(300);
const total = await page.getByTestId('stay-total').textContent();
if (!/50\s?000/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-hotels-chambre');
await page.getByTestId('stay-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('stay-card').waitFor();
const orderId = page.url().split('/').pop();
await page.getByTestId('parcel-read-recipient-code').click();
const code = (await page.getByTestId('parcel-recipient-code').textContent()).match(/(\d{6})/)[1];
await shot('03-hotels-reservation');

// 2. L'hôtesse voit la réservation du jour et confirme l'arrivée avec le code
await as('hotel', '/vendeur/hotel');
await page.getByTestId('host-stay').first().waitFor();
await shot('04-hotels-hotesse');
await page.getByTestId('host-stay').first().click();
await page.getByTestId('seller-stay-card').waitFor();
await page.getByTestId('seller-job-code').click();
await page.keyboard.type(code);
await sleep(300);
await shot('05-hotels-arrivee');
await page.getByTestId('seller-job-confirm').click();
await page.getByTestId('seller-job-confirm').waitFor({ state: 'detached', timeout: 10_000 });

// 3. La cliente voit l'arrivée confirmée
await as('buyer', `/commande/${orderId}`);
await page.getByTestId('stay-card').getByText('Arrivée confirmée').waitFor({ timeout: 15_000 });
await shot('06-hotels-arrivee-confirmee');

await browser.close();
console.log('Parcours hôtels : OK (sans serveur)');
