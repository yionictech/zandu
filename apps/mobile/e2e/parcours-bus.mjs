/**
 * Billets de bus dans la démonstration locale (sans serveur) : l'acheteuse cherche un départ
 * Pointe-Noire → Brazzaville demain, prend deux places, paie, voit les codes ; la compagnie
 * embarque un passager avec son code et voit la liste.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-bus node e2e/parcours-bus.mjs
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

// 1. Recherche : Pointe-Noire → Brazzaville, demain
await as('buyer', '/');
await page.getByTestId('service-bus').click();
await page.getByTestId('bus-from-Pointe-Noire').click();
await page.getByTestId('bus-to-Brazzaville').click();
await page.getByTestId('bus-day-1').click();
const first = page.getByTestId(/^bus-trip-/).first();
await first.waitFor();
await sleep(400);
await shot('01-bus-departs');

// 2. Deux passagers, paiement Mobile Money
await first.click();
await page.getByTestId('bus-route').waitFor();
await page.getByTestId('bus-add-passenger').click();
await page.getByTestId('bus-passenger-1-name').fill('Grâce Nkounkou');
await page.getByTestId('bus-passenger-1-phone').fill('05 300 11 22');
await sleep(300);
await shot('02-bus-passagers');
await page.getByTestId('bus-pay').click();
await page.getByTestId('payment-ticket').waitFor();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('ticket-card').waitFor();
await page.getByTestId('ticket-code').nth(1).waitFor();
const code = (await page.getByTestId('ticket-code').nth(1).textContent()).trim();
await sleep(400);
await shot('03-bus-billets');

// 3. La compagnie embarque le passager avec son code
await as('bus', '/vendeur/bus');
await page.getByTestId('company-trip').first().waitFor();
await shot('04-bus-compagnie');
// Le départ acheté : celui qui a des places vendues.
await page.getByTestId('company-trip').filter({ hasText: '2/70' }).first().click();
await page.getByTestId('board-code').fill(code);
await page.getByTestId('board-submit').click();
await page.getByText('embarqué(e)', { exact: false }).waitFor();
await page.getByTestId('passenger').nth(1).getByText('Embarqué').waitFor();
await sleep(300);
await shot('05-bus-embarquement');

await browser.close();
console.log('Parcours billets de bus : OK (sans serveur)');
