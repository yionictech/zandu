/**
 * Réassort chez les grossistes dans la démonstration locale (sans serveur) : la boutiquière
 * ouvre « Grossistes », le Dépôt du Grand Marché et ses produits au carton ; le pack d'eau
 * entre au panier au minimum de 5 packs, elle paie par Mobile Money (un seul frais de
 * livraison). Le grossiste règle ensuite le carton et le minimum d'un produit.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-grossistes node e2e/parcours-grossistes.mjs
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
const visible = (text) => page.locator(`text=${text} >> visible=true`).first();

// 1. Accueil › Grossistes
await as('buyer', '/');
await page.getByTestId('service-grossistes').click();
await visible('Dépôt du Grand Marché').waitFor();
await sleep(400);
await shot('01-grossistes');

// 2. Le grossiste : produits au carton, minimum affiché
await visible('Dépôt du Grand Marché').click();
await visible('Carton de 24 · min. 2').waitFor();
await sleep(400);
await shot('02-produits-au-carton');

// 3. Le pack d'eau : prix du pack, prix à l'unité, minimum de 5
await visible('Eau minérale 1,5 L, pack de 12').click();
const pack = page.locator('[data-testid="product-pack"] >> visible=true').first();
await pack.waitFor();
const label = await pack.textContent();
if (!/Carton de 12 · 325.FCFA l’unité · min\. 5/.test(label ?? ''))
  throw new Error(`Carton mal affiché : ${label}`);
await sleep(300);
await shot('03-pack-eau');

// 4. Au panier : 5 packs d'office ; payer (un seul frais de livraison)
await page.getByTestId('buy-now').last().click();
await page.getByTestId('zone-Tié-Tié').last().click();
await page.getByTestId('checkout-name').last().fill('Prisca Nkounkou');
await page.getByTestId('checkout-phone').last().fill('06 612 34 98');
await page.getByTestId('checkout-landmark').last().fill('Boutique Chez Prisca, marché de Tié-Tié');
await visible('19 500').waitFor();
await sleep(300);
await shot('04-livraison-5-packs');
await page.getByTestId('checkout-continue').last().click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await sleep(300);
await shot('05-paye');

// 5. Le grossiste règle le carton et le minimum d'un produit
await as('wholesale', '/vendeur/produits');
await visible('Arachides décortiquées, sac de 25 kg').click();
await page.getByTestId('wholesale-product-card').waitFor();
await page.getByTestId('wholesale-min-quantity').last().fill('4');
await page.getByTestId('wholesale-product-save').last().click();
await visible('Carton et minimum enregistrés.').waitFor();
await sleep(300);
await shot('06-grossiste-minimum');

await browser.close();
console.log('Parcours grossistes : OK (sans serveur)');
