/**
 * Pressing à domicile dans la démonstration locale (sans serveur) : l'acheteuse choisit ses
 * pièces, un créneau de collecte et paie ; le pressing marque le linge collecté puis prêt ; au
 * retour, il saisit le code reçu par la cliente.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-pressing node e2e/parcours-pressing.mjs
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

// 1. Accueil › Pressing : l'annuaire, puis les pièces
await as('buyer', '/');
await page.getByTestId('service-pressing').click();
await page
  .getByTestId(/^pressing-/)
  .first()
  .waitFor();
await sleep(400);
await shot('01-pressing-annuaire');
await page
  .getByTestId(/^pressing-/)
  .first()
  .click();
await page.getByTestId('laundry-piece-Chemise').waitFor();
for (let i = 0; i < 3; i++) await page.getByLabel('Chemise : plus un').click();
await page.getByLabel('Pantalon : plus un').click();
await page.getByLabel('Pantalon : plus un').click();
await page.getByTestId('laundry-when-day-1').click();
await page.getByTestId('laundry-when-hour-10').click();
await page.getByTestId(/^laundry-zone-Tié-Tié/).click();
await page.getByTestId('laundry-landmark').fill("Tié-Tié, derrière l'école Saint-Pierre");
await sleep(300);
const total = await page.getByTestId('laundry-total').textContent();
if (!/3\s?700/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-pressing-commande');
await page.getByTestId('laundry-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('laundry-card').waitFor();
const orderId = page.url().split('/').pop();
await page.getByTestId('parcel-read-recipient-code').click();
const code = (await page.getByTestId('parcel-recipient-code').textContent()).match(/(\d{6})/)[1];
await shot('03-pressing-suivi');

// 2. Le pressing collecte, puis rapporte le linge
await as('pressing', `/vendeur/commande/${orderId}`);
await page.getByTestId('seller-laundry-card').waitFor();
await shot('04-pressing-a-collecter');
await page.getByTestId('seller-laundry-collected').click();
await page.getByTestId('seller-laundry-ready').click();
await page.getByTestId('seller-job-code').click();
await page.keyboard.type(code);
await sleep(300);
await shot('05-pressing-retour');
await page.getByTestId('seller-job-confirm').click();
await page.getByTestId('seller-job-confirm').waitFor({ state: 'detached', timeout: 10_000 });

// 3. La cliente vérifie et confirme
await as('buyer', `/commande/${orderId}`);
await page.getByTestId('laundry-step').getByText('Rendu').waitFor();
await page.getByTestId('order-confirm').click();
await page
  .getByTestId('order-status')
  .getByText(/TERMIN/)
  .waitFor({ timeout: 10_000 });
await shot('06-pressing-termine');

await browser.close();
console.log('Parcours pressing à domicile : OK (sans serveur)');
