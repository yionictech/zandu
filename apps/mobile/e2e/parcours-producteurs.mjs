/**
 * Vente directe agricole dans la démonstration locale (sans serveur) : l'acheteuse trouve la
 * productrice par production, voit ses récoltes au prix du marché (au régime, au kg…) et
 * l'origine d'un produit ; la productrice met à jour sa fiche et l'unité d'une récolte.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-producteurs node e2e/parcours-producteurs.mjs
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

// 1. Accueil › Producteurs › Bananes
await as('buyer', '/');
await page.getByTestId('service-producteurs').click();
await page.getByTestId('farm-crop-banane').click();
await page.getByTestId('farm-Les Champs de Loudima').waitFor();
await sleep(400);
await shot('01-producteurs');

// 2. La productrice : village, marché, récoltes à l'unité
await page.getByTestId('farm-Les Champs de Loudima').click();
await page.getByText('Au Marché Tié-Tié : mercredi, samedi').waitFor();
await page.locator('text=/ régime >> visible=true').first().waitFor();
await sleep(400);
await shot('02-productrice-recoltes');

// 3. Une récolte : prix au régime, récolte fraîche, origine
await page.locator('text=Bananes plantain >> visible=true').first().click();
await page.getByTestId('product-farm').waitFor();
await page.getByText('Récolte fraîche').waitFor();
await page.getByText('Origine : Loudima (Bouenza)').waitFor();
await sleep(400);
await shot('03-recolte-origine');

// 4. La productrice : sa fiche, puis l'unité d'une récolte
await as('farm', '/vendeur/ferme');
await page.getByTestId('farm-village').waitFor();
await page.getByTestId('farm-profile-crop-miel').click();
await page.getByTestId('farm-save').click();
await page.getByText('Fiche enregistrée.').waitFor();
await shot('04-fiche-productrice');

await browser.close();
console.log('Parcours producteurs : OK (sans serveur)');
