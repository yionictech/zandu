/**
 * Billetterie d'événements dans la démonstration locale (sans serveur) : l'acheteuse choisit le
 * concert de ce soir, prend deux billets et paie ; ses QR codes s'affichent ; l'organisatrice
 * contrôle un billet à l'entrée (une seule fois) ; le billet apparaît « contrôlé ».
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-billetterie node e2e/parcours-billetterie.mjs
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

// 1. Accueil › Billetterie : l'agenda de Pointe-Noire, puis le concert de ce soir
await as('buyer', '/');
await page.getByTestId('service-evenements').click();
await page.getByText('Nuit de la rumba').first().waitFor();
await sleep(400);
await shot('01-billetterie-agenda');
await page.getByText('Nuit de la rumba').first().click();
await page.getByTestId('event-tier-Standard').waitFor();
await page.getByLabel('Standard : plus un').click();
await page.getByLabel('Standard : plus un').click();
await sleep(300);
const total = await page.getByTestId('event-total').textContent();
if (!/10\s?000/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-billetterie-choix');
await page.getByTestId('event-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('event-qr-1').waitFor({ timeout: 10_000 });
const orderId = page.url().split('/').pop();
const code = (await page.getByTestId('event-code-0').textContent()).match(/([A-Z0-9]{6})$/)[1];
await shot('03-billetterie-qr');

// 2. L'organisatrice contrôle le billet à l'entrée (une seule fois)
await as('events', '/vendeur/evenements');
await page.getByTestId('organizer-event').first().click();
await page.getByTestId('check-in-code').waitFor();
await page.getByTestId('check-in-code').fill(code);
await page.getByTestId('check-in-submit').click();
await page.getByTestId('check-in-ok').waitFor({ timeout: 10_000 });
await sleep(300);
await shot('04-billetterie-controle');
await page.getByTestId('check-in-code').fill(code);
await page.getByTestId('check-in-submit').click();
await page.getByText('Billet déjà contrôlé').waitFor({ timeout: 10_000 });
await shot('05-billetterie-doublon');

// 3. Côté acheteuse : le billet est marqué contrôlé
await as('buyer', `/commande/${orderId}`);
await page.getByText('Billet contrôlé').first().waitFor({ timeout: 15_000 });
await shot('06-billetterie-billet-controle');

await browser.close();
console.log('Parcours billetterie : OK (sans serveur)');
