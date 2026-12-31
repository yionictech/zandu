/**
 * Ordonnances en pharmacie dans la démonstration locale (sans serveur) : l'acheteuse
 * photographie son ordonnance et l'envoie à la Pharmacie de Tié-Tié ; la pharmacienne lit la
 * photo et répond par un devis ligne à ligne (avec un générique) ; l'acheteuse accepte et paie
 * par Mobile Money, la commande part comme un achat. Une seconde ordonnance reçoit le devis
 * automatique de la pharmacie de démonstration au bout de 2 minutes (horloge avancée).
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-ordonnances node e2e/parcours-ordonnances.mjs
 */
import { fileURLToPath } from 'node:url';
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const PHOTO = fileURLToPath(
  new URL('../../../db/seeds/demo/images/fer-a-repasser.jpg', import.meta.url),
);

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
await page.clock.install();
const as = async (role, path) => {
  await page.goto(`${WEB}/compte`);
  await page.getByTestId(`demo-${role}`).last().click();
  await sleep(500);
  if (path) await page.goto(`${WEB}${path}`);
};
/** L'élément visible (les écrans précédents restent montés, cachés). */
const vis = (id) => page.locator(`[data-testid="${id}"] >> visible=true`).first();
const send = async (note) => {
  await page.getByTestId('prescription-new').last().click();
  await page
    .getByText(/^Pharmacie de Tié-Tié ·/)
    .last()
    .click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('prescription-add-photo').last().click(),
  ]);
  await chooser.setFiles(PHOTO);
  await page.locator('img >> visible=true').last().waitFor();
  await page.getByTestId('prescription-note').last().fill(note);
  await page
    .getByTestId(/^prescription-zone-Tié-Tié/)
    .last()
    .click();
  await page
    .getByTestId('prescription-landmark')
    .last()
    .fill("Tié-Tié, derrière l'école Saint-Pierre, portail bleu");
};

// 1. Accueil › Ordonnances : comment ça marche
await as('buyer', '/');
await page.getByTestId('service-ordonnances').click();
await page.locator('text=Aucune ordonnance envoyée >> visible=true').first().waitFor();
await sleep(300);
await shot('01-ordonnances');

// 2. Envoyer l'ordonnance : pharmacie, photo, adresse
await send('Pour ma fille de 8 ans');
await sleep(300);
await shot('02-envoi-ordonnance');
await page.getByTestId('prescription-send').last().click();
await vis('prescription-requested').waitFor({ timeout: 15_000 });
await sleep(300);
await shot('03-ordonnance-envoyee');

// 3. La pharmacienne lit la photo et répond par un devis (un générique)
await as('pharmacy', '/vendeur/ordonnances');
await vis('seller-prescription-requested').waitFor();
await page.getByTestId('rx-line-name-0').last().fill('Amoxicilline 250 mg sirop');
await page.getByTestId('rx-line-price-0').last().fill('3500');
await page.getByTestId('rx-add-line').last().click();
await page.getByTestId('rx-line-name-1').last().fill('Paracétamol pédiatrique');
await page.getByTestId('rx-line-qty-1').last().fill('2');
await page.getByTestId('rx-line-price-1').last().fill('1200');
await page.getByText('Générique / équivalent').last().click();
await sleep(300);
await shot('04-devis-pharmacie');
await page.getByTestId('rx-send-quote').last().click();
await vis('seller-prescription-quoted').waitFor({ timeout: 15_000 });

// 4. L'acheteuse voit le devis, accepte et paie
await as('buyer', '/ordonnances');
await vis('prescription-quote').waitFor();
await page.locator('text=/3.500/ >> visible=true').first().waitFor();
await sleep(300);
await shot('05-devis-recu');
await vis('prescription-accept').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await page.goto(`${WEB}/ordonnances`);
await vis('prescription-accepted').waitFor();
await vis('prescription-open-order').click();
await page.locator('text=Amoxicilline 250 mg sirop >> visible=true').first().waitFor();
await sleep(300);
await shot('06-commande');

// 5. Une deuxième ordonnance : devis automatique au bout de 2 minutes
await page.goto(`${WEB}/ordonnances`);
await send('Renouvellement du traitement');
await page.getByTestId('prescription-send').last().click();
await vis('prescription-requested').waitFor({ timeout: 15_000 });
await page.clock.fastForward(125_000);
await page.reload();
await vis('prescription-quoted').waitFor({ timeout: 15_000 });
await sleep(300);
await shot('07-devis-automatique');

await browser.close();
console.log('Parcours ordonnances : OK (sans serveur)');
