/**
 * Artisans à domicile dans la démonstration locale (sans serveur) : l'acheteuse demande un
 * devis au plombier ; l'artisan répond par un prix et un créneau ; elle accepte et paie ; le
 * travail fini, l'artisan saisit le code reçu par la cliente.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-artisans node e2e/parcours-artisans.mjs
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

// 1. Accueil › Artisans : l'annuaire, puis la demande de devis
await as('buyer', '/');
await page.getByTestId('service-artisans').click();
await page
  .getByTestId(/^artisan-/)
  .first()
  .waitFor();
await sleep(400);
await shot('01-artisans-annuaire');
await page
  .getByTestId(/^artisan-/)
  .first()
  .click();
await page
  .getByTestId(/^booking-prestation-/)
  .first()
  .click();
await page.getByTestId('booking-description').fill('Fuite sous l’évier de la cuisine, depuis hier');
await page.getByTestId('booking-when-day-1').click();
await page.getByTestId('booking-when-hour-10').click();
await page.getByTestId(/^booking-zone-Tié-Tié/).click();
await page.getByTestId('booking-landmark').fill("Tié-Tié, derrière l'école Saint-Pierre");
await sleep(300);
await shot('02-artisans-demande');
await page.getByTestId('booking-send').click();
await page.getByTestId('booking-requested').waitFor();

// 2. L'artisan répond : prix et créneau
await as('artisan', '/vendeur');
await page.getByTestId('seller-bookings-link').click();
await page.getByTestId('seller-booking-requested').waitFor();
await page.getByTestId('quote-price').fill('15000');
await page.getByTestId('quote-slot-day-1').click();
await page.getByTestId('quote-slot-hour-10').click();
await sleep(300);
await shot('03-artisans-devis');
await page.getByTestId('quote-send').click();
await page.getByTestId('seller-booking-quoted').waitFor();

// 3. La cliente accepte et paie
await as('buyer', '/devis');
await page.getByTestId('booking-quoted').waitFor();
await sleep(300);
await shot('04-artisans-devis-recu');
await page.getByTestId('booking-accept').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('booking-card').waitFor();
const orderId = page.url().split('/').pop();
await page.getByTestId('parcel-read-recipient-code').click();
const code = (await page.getByTestId('parcel-recipient-code').textContent()).match(/(\d{6})/)[1];
await shot('05-artisans-rendez-vous');

// 4. Travail fini : l'artisan saisit le code de la cliente
await as('artisan', `/vendeur/commande/${orderId}`);
await page.getByTestId('seller-booking-card').waitFor();
await page.getByTestId('seller-job-code').click();
await page.keyboard.type(code);
await sleep(300);
await shot('06-artisans-code');
await page.getByTestId('seller-job-confirm').click();
await page.getByTestId('seller-job-confirm').waitFor({ state: 'detached', timeout: 10_000 });

// 5. La cliente confirme que tout va bien
await as('buyer', `/commande/${orderId}`);
await page.getByTestId('order-confirm').click();
await page
  .getByTestId('order-status')
  .getByText(/TERMIN/)
  .waitFor({ timeout: 10_000 });
await shot('07-artisans-termine');

await browser.close();
console.log('Parcours artisans à domicile : OK (sans serveur)');
