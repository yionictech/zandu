/**
 * Billets de train dans la démonstration locale (sans serveur) : la voyageuse ouvre « Train »,
 * Pointe-Noire → Brazzaville demain, voit la 1re et la 2e classe, paie une place en 2e par
 * Mobile Money et reçoit sa voiture, sa place et son code ; le contrôleur de la compagnie
 * saisit le code à quai, puis la compagnie publie un départ en 1re classe.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-train node e2e/parcours-train.mjs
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

// 1. Accueil › Train : Pointe-Noire → Brazzaville, demain ; 1re et 2e classe
await as('buyer', '/');
await page.getByTestId('service-train').click();
await page.getByTestId('bus-from-Pointe-Noire').click();
await page.getByTestId('bus-to-Brazzaville').click();
await page.getByTestId('bus-day-1').click();
await page
  .getByTestId(/^bus-trip-/)
  .filter({ hasText: '1re classe' })
  .first()
  .waitFor();
const second = page
  .getByTestId(/^bus-trip-/)
  .filter({ hasText: '2e classe' })
  .first();
await second.waitFor();
await sleep(400);
await shot('01-train-classes');

// 2. Le départ en 2e classe : un passager, payé par Mobile Money
await second.click();
await page.getByText('2e classe · Voitures B', { exact: false }).waitFor();
await sleep(300);
await shot('02-train-depart');
await page.getByTestId('bus-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('ticket-code').first().waitFor();
await page.getByText('Voiture B1 · place 1').waitFor();
const code = (await page.getByTestId('ticket-code').first().textContent()).trim();
await sleep(400);
await shot('03-train-billet');

// 3. Le contrôleur saisit le code à quai
await as('train', '/vendeur/bus');
await page
  .getByTestId('company-trip')
  .filter({ hasText: '2e classe' })
  .filter({ hasText: '1/400' })
  .first()
  .click();
await page.getByTestId('board-code').fill(code);
await page.getByTestId('board-submit').click();
await page.getByText('embarqué(e)', { exact: false }).waitFor();
await sleep(300);
await shot('04-controle-a-quai');

// 4. La compagnie publie un départ en 1re classe (gares de la ligne seulement)
await page.goto(`${WEB}/vendeur/bus`);
await page.getByTestId('company-new-trip').click();
await page.getByTestId('trip-class-first').click();
await page.getByTestId('trip-to-Dolisie').click();
await page.getByTestId('trip-point').fill('Gare centrale de Pointe-Noire');
await sleep(300);
await shot('05-nouveau-depart');
await page.getByTestId('trip-publish').click();
await page.getByTestId('company-new-trip').waitFor();
await page
  .getByTestId('company-trip')
  .filter({ hasText: 'Dolisie · 1re classe' })
  .first()
  .waitFor();

await browser.close();
console.log('Parcours train : OK (sans serveur)');
