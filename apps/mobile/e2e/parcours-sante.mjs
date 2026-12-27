/**
 * Rendez-vous médecin dans la démonstration locale (sans serveur) : l'acheteuse prend une
 * consultation payée d'avance chez le généraliste et paie ; elle voit aussi son rendez-vous de
 * demain (sur place). Le médecin marque faite la consultation passée de son agenda du jour.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-sante node e2e/parcours-sante.mjs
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

// 1. Accueil › Médecin : généralistes
await as('buyer', '/');
await page.getByTestId('service-sante').click();
await page.getByTestId('health-specialty-generaliste').click();
await page.getByTestId('clinic-Cabinet médical Les Palmiers').waitFor();
await sleep(400);
await shot('01-sante-cabinets');
await page.getByTestId('clinic-Cabinet médical Les Palmiers').click();
await page.getByTestId('health-day-1').click();
await page.locator('[data-testid^="health-slot-"]').first().waitFor();
await page.locator('[data-testid^="health-slot-"]').first().click();
await page.getByTestId('health-pay-online').click();
await page.getByTestId('health-reason').fill('Douleurs au dos depuis une semaine');
await sleep(300);
const total = await page.getByTestId('health-total').textContent();
if (!/10\s?000/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-sante-creneau');
await page.getByTestId('health-book').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('appointment-card').waitFor();
await shot('03-sante-confirme');

// 2. Mes rendez-vous : celui payé et celui de demain (sur place)
await page.goto(`${WEB}/sante/rendez-vous`);
await page.getByTestId('health-appointment').nth(1).waitFor();
await shot('04-sante-mes-rendez-vous');

// 3. Le médecin : consultation passée de l'agenda du jour, marquée faite
await as('clinic', '/vendeur/agenda');
await page.getByTestId('agenda-done').first().waitFor();
await shot('05-sante-agenda');
await page.getByTestId('agenda-done').first().click();
await page.getByTestId('agenda-done').waitFor({ state: 'detached', timeout: 10_000 });
await page.getByText('Consultation faite').first().waitFor();

await browser.close();
console.log('Parcours rendez-vous médecin : OK (sans serveur)');
