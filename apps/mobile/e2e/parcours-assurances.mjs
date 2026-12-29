/**
 * Petites assurances dans la démonstration locale (sans serveur) : l'acheteuse voit son
 * contrat santé (attestation, échéance), souscrit une assurance moto pour 3 mois, paie par
 * Mobile Money et reçoit son attestation ; puis déclare un sinistre avec une photo, que
 * l'assureur de démonstration accepte puis règle (2 minutes à chaque étape, horloge avancée).
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-assurances node e2e/parcours-assurances.mjs
 */
import { fileURLToPath } from 'node:url';
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const PHOTO = fileURLToPath(
  new URL('../../../db/seeds/demo/images/fer-a-repasser.jpg', import.meta.url),
);

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
// Horloge contrôlée : l'assureur de démonstration répond au bout de 2 minutes.
await page.clock.install();
await page.goto(`${WEB}/compte`);
await page.getByTestId('demo-buyer').last().click();
await sleep(500);

// 1. Accueil › Assurances : mon contrat santé, les formules
await page.goto(`${WEB}/`);
await page.getByTestId('service-assurances').click();
await page.getByTestId('policy-sante-essentiel').waitFor();
await sleep(400);
await shot('01-assurances');

// 2. L'attestation du contrat santé
await page.getByTestId('policy-sante-essentiel').click();
await page.locator('text=ZA-K7PM-3QXD >> visible=true').first().waitFor();
// Le sinistre déjà réglé : indemnité retenue et référence du versement.
await page.locator('text=Indemnisée >> visible=true').first().waitFor();
await page.locator('text=12 600 >> visible=true').first().waitFor();
await sleep(300);
await shot('02-attestation-sante');

// 3. Souscrire l'assurance moto : plaque, 3 mois, paiement Mobile Money
await page.goto(`${WEB}/assurances`);
await page.getByTestId('plan-moto-tiers').click();
await page.getByTestId('insurance-detail').fill('PN 4521 CD');
await page.getByTestId('insurance-months-3').click();
await sleep(300);
await shot('03-souscription-moto');
await page.getByTestId('insurance-pay').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });

// 4. L'attestation moto est délivrée au paiement
await page.goto(`${WEB}/assurances`);
await page.getByTestId('policy-moto-tiers').click();
await page.locator('text=Couvert >> visible=true').first().waitFor();
const number = await page.getByTestId('insurance-certificate-no').last().textContent();
if (!/^ZA-/.test(number ?? '')) throw new Error(`Attestation absente : ${number}`);
await sleep(300);
await shot('04-attestation-moto');

// 5. Déclarer un sinistre
await page.getByTestId('claim-amount').last().fill('45000');
await page
  .getByTestId('claim-description')
  .last()
  .fill('Choc avec un taxi au rond-point Lumumba, rétroviseur cassé');
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.getByTestId('claim-add-photo').last().click(),
]);
await chooser.setFiles(PHOTO);
await page.locator('img >> visible=true').last().waitFor();
await page.getByTestId('claim-send').last().click();
await page.locator('text=Déclaration envoyée >> visible=true').first().waitFor();
await page.locator('text=En cours d’examen >> visible=true').first().waitFor();
await sleep(300);
await shot('05-sinistre-declare');

// 6. L'assureur accepte (2 minutes), puis verse l'indemnité (2 minutes de plus)
for (const step of ['Acceptée', 'Indemnisée']) {
  await page.clock.fastForward(125_000);
  await page.reload();
  await page.getByTestId('claim-approved').first().waitFor({ timeout: 15_000 });
  await page.locator(`text=${step} >> visible=true`).first().waitFor({ timeout: 15_000 });
}
await page.locator('text=Versée le >> visible=true').first().waitFor();
await sleep(300);
await page.getByTestId('claim').last().scrollIntoViewIfNeeded();
await sleep(300);
await shot('06-sinistre-indemnise');

await browser.close();
console.log('Parcours assurances : OK (sans serveur)');
