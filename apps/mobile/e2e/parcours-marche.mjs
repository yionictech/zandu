/**
 * Courses au marché dans la démonstration locale (sans serveur) : l'acheteuse écrit sa liste
 * et son budget, paie ; le livreur accepte, achète, saisit le ticket avec sa photo ; le reste du
 * budget est remboursé ; il livre avec le code reçu par SMS.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-marche node e2e/parcours-marche.mjs
 */
import { fileURLToPath } from 'node:url';
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const TICKET = fileURLToPath(
  new URL('../../../db/seeds/demo/images/cafe-congo.jpg', import.meta.url),
);
const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
const as = async (role, path) => {
  await page.goto(`${WEB}/compte`);
  await page.getByTestId(`demo-${role}`).last().click();
  await sleep(500);
  if (path) await page.goto(`${WEB}${path}`);
};

// 1. La liste, le budget, la livraison
await as('buyer', '/');
await page.getByTestId('service-errand').click();
await page.getByTestId(/^errand-market-zone-Lumumba/).click();
await page.getByText('Grand marché').first().click();
await page
  .getByTestId('errand-list-input')
  .fill('2 kg de tomates\n1 régime de plantain\n1 L d’huile');
await page.getByTestId('errand-budget-15000').click();
await page.getByTestId(/^errand-zone-Tié-Tié/).click();
await page.getByTestId('errand-landmark').fill("Tié-Tié, derrière l'école Saint-Pierre");
await page.getByTestId('errand-total').waitFor();
await sleep(400);
await shot('01-marche-liste');
await page.getByTestId('errand-continue').click();
await page.getByTestId('payment-errand').waitFor();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('errand-card').waitFor();
const orderId = page.url().split('/').pop();
const ref = (await page.textContent('body')).match(/ZD-[A-Z0-9]{8}/)[0];
await shot('02-marche-en-attente');

// 2. Le livreur accepte, achète, photographie le ticket
await as('rider', '/livreur');
await page.getByTestId(`offer-accept-${ref}`).click();
await page.getByTestId('errand-list').waitFor();
await page.getByTestId('errand-spent').fill('12350');
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.getByTestId('errand-gallery').click(),
]);
await chooser.setFiles(TICKET);
await page.getByTestId('errand-confirm').waitFor();
await sleep(500);
await shot('03-marche-ticket');
await page.getByTestId('errand-confirm').click();
// Achats enregistrés : la carte du ticket disparaît, le livreur peut partir.
await page.getByTestId('errand-list').waitFor({ state: 'detached', timeout: 15_000 });

// 3. La cliente voit le ticket et le remboursement
await as('buyer', `/commande/${orderId}`);
await page.getByTestId('errand-bought').waitFor();
await shot('04-marche-achats');
await page.goto(`${WEB}/notifications`);
const handover = page.getByText('Code de remise de la commande', { exact: false }).first();
await handover.waitFor();
const code = (await handover.textContent()).match(/(\d{6})/)[1];

// 4. Livraison avec le code
await as('rider', `/livreur/${orderId}`);
await page.getByTestId('rider-check-0').click();
await page.getByTestId('rider-pickup').click();
await page.getByTestId('rider-arrived').click();
for (const digit of code) await page.getByTestId(`pad-${digit}`).click();
await page.getByTestId('rider-handover').click();
await page.getByTestId('handover-done').waitFor();
await shot('05-marche-livre');

await browser.close();
console.log(`Parcours courses au marché : OK (${ref}, sans serveur)`);
