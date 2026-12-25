/**
 * Recharges et factures dans la démonstration locale (sans serveur) : du crédit Airtel, puis
 * l'électricité prépayée avec le code à taper sur le compteur.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-recharges node e2e/parcours-recharges.mjs
 */
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
await page.goto(`${WEB}/compte`);
await page.getByTestId('demo-buyer').last().click();
await sleep(500);

const payAndTrack = async () => {
  await page.getByTestId('service-continue').click();
  await page.getByTestId('payment-service').waitFor();
  await page.getByTestId('payment-pay').click();
  await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
  await page.getByTestId('payment-track').click();
  await page.getByTestId('service-card').waitFor();
};

// 1. Crédit Airtel pour un proche
await page.goto(WEB);
await page.getByTestId('service-topup').click();
await page.getByTestId('service-phone').fill('05 512 12 12');
await page.getByTestId('service-amount-2000').click();
await page.getByTestId('service-total').getByText('FCFA').waitFor();
await shot('01-recharges-credit');
await payAndTrack();
await page.getByText('C’est fait').last().waitFor();
await shot('02-recharges-credit-fait');

// 2. Électricité prépayée : le code du compteur
await page.goto(`${WEB}/recharges`);
await page.getByTestId('service-tab-bill').click();
await page.getByTestId('service-biller-e2c-prepaid').click();
await page.getByTestId('service-reference').fill('123 4567 8901');
await page.getByTestId('service-check').click();
await page.getByTestId('service-bill-amount').fill('10000');
await page.getByTestId('service-total').getByText('10 150', { exact: false }).waitFor();
await shot('03-recharges-electricite');
await payAndTrack();
await page.getByTestId('service-token').waitFor();
await shot('04-recharges-code-compteur');

await browser.close();
console.log('Parcours recharges et factures : OK (sans serveur)');
