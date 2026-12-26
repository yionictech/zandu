/**
 * Gaz et eau dans la démonstration locale (sans serveur) : l'acheteuse voit les bouteilles du
 * dépôt, s'abonne à une recharge de 12,5 kg (échange, tous les 14 jours, première aujourd'hui),
 * reçoit l'échéance, recommande en un geste et paie par Mobile Money.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-gaz node e2e/parcours-gaz.mjs
 */
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
await page.goto(`${WEB}/compte`);
await page.getByTestId('demo-buyer').last().click();
await sleep(500);
await page.goto(`${WEB}/`);

// 1. Les bouteilles de gaz du dépôt
await page.getByTestId('service-gaz').click();
await page.getByText('Gaz butane 12,5 kg').last().waitFor();
await sleep(400);
await shot('01-gaz-liste');

// 2. Abonnement : 12,5 kg en échange, tous les 14 jours, première recharge aujourd'hui
await page.getByTestId('refill-subscribe').click();
await page
  .getByTestId(/^refill-product-/)
  .filter({ hasText: '12,5 kg' })
  .click();
await page.getByTestId('dish-option-0-Échange').click();
await page.getByTestId('refill-every-14').click();
await page.getByTestId('refill-first-0').click();
await page.getByTestId(/^refill-zone-Tié-Tié/).click();
await page.getByTestId('refill-landmark').fill("Tié-Tié, derrière l'école Saint-Pierre");
await page.getByText('6 500 FCFA · Tous les 14 jours', { exact: false }).waitFor();
await shot('02-abonnement');
await page.getByTestId('refill-save').click();

// 3. Échéance atteinte : « C'est le moment de recommander », puis paiement
await page.getByTestId('refill-subscription').waitFor();
await page.getByText('C’est le moment de recommander').waitFor();
await sleep(300);
await shot('03-abonnement-echu');
await page.getByTestId(/^refill-order-/).click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await shot('04-recharge-payee');

await browser.close();
console.log('Parcours gaz et eau : OK (sans serveur)');
