/**
 * Cours et soutien scolaire dans la démonstration locale (sans serveur) : l'acheteuse réserve
 * un forfait de 4 séances de maths à domicile pour son fils et paie ; la professeure marque
 * faite la séance d'hier (forfait déjà pris) ; l'acheteuse annule une séance à venir.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-cours node e2e/parcours-cours.mjs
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

// 1. Accueil › Cours et soutien : maths, collège
await as('buyer', '/');
await page.getByTestId('service-cours').click();
await page.getByTestId('lesson-subject-maths').click();
await page.getByTestId('lesson-level-college').click();
await page.getByTestId('course-Maths 3e : préparation du BEPC').waitFor();
await sleep(400);
await shot('01-cours-recherche');
await page.getByTestId('course-Maths 3e : préparation du BEPC').click();
await page.getByTestId('lesson-pack-4').waitFor();
// Premier créneau libre (les séances déjà prises sont grisées)
await page.locator('[data-testid^="lesson-slot-"]').first().click();
await page.getByTestId('lesson-student').fill('Grâce');
await page
  .getByTestId('lesson-landmark')

  .fill('Tié-Tié, près du marché, portail vert');
await sleep(300);
const total = await page.getByTestId('lesson-total').textContent();
if (!/20\s?000/.test(total)) throw new Error(`Total inattendu : ${total}`);
await shot('02-cours-reservation');
await page.getByTestId('lesson-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.getByTestId('payment-track').click();
await page.getByTestId('lesson-card').waitFor();
await shot('03-cours-seance');
await page.getByTestId('lesson-cancel').click();
await page
  .getByTestId('order-status')
  .getByText(/REMBOURS|ANNUL/)
  .waitFor({ timeout: 10_000 });

// 2. La professeure : la séance d'hier est à marquer faite
await as('tutor', '/vendeur/cours');
await page.getByTestId('tutor-done').first().waitFor();
await shot('04-cours-professeure');
const before = await page.getByTestId('tutor-lesson').count();
await page.getByTestId('tutor-done').first().click();
await page.waitForFunction(
  (n) => document.querySelectorAll('[data-testid="tutor-lesson"]').length === n - 1,
  before,
  { timeout: 10_000 },
);
await page.getByTestId('tutor-course').first().scrollIntoViewIfNeeded();
await shot('05-cours-mes-cours');

await browser.close();
console.log('Parcours cours et soutien scolaire : OK (sans serveur)');
