/**
 * Démarches administratives dans la démonstration locale (sans serveur) : l'acheteuse voit
 * son dossier passeport (3 pièces sur 6, rendez-vous), coche une pièce ; puis ouvre le guide
 * du casier judiciaire, suit le dossier, coche les pièces et fixe son rendez-vous.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-demarches node e2e/parcours-demarches.mjs
 */
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
await page.goto(`${WEB}/compte`);
await page.getByTestId('demo-buyer').last().click();
await sleep(500);

// 1. Accueil › Démarches : mon dossier passeport, puis le guide
await page.goto(`${WEB}/`);
await page.getByTestId('service-demarches').click();
await page.getByTestId('dossier-passeport').waitFor();
await page.locator('text=3/6 pièces >> visible=true').first().waitFor();
await sleep(400);
await shot('01-demarches');

// 2. Le dossier passeport : une pièce de plus
await page.getByTestId('dossier-passeport').click();
await page.getByTestId('dossier-piece-2').click();
await page.locator('text=4/6 pièces >> visible=true').first().waitFor();
await sleep(300);
await shot('02-dossier-passeport');

// 3. Le guide du casier judiciaire, puis le dossier : pièces et rendez-vous
await page.goto(`${WEB}/demarches`);
await page.getByTestId('procedure-category-justice').click();
await page.getByTestId('procedure-casier-judiciaire').click();
await page.locator('text=Pièces à réunir >> visible=true').first().waitFor();
await sleep(300);
await shot('03-guide-casier');
await page.getByTestId('procedure-start').click();
await page.getByTestId('dossier-piece-0').click();
await page.locator('text=1/2 pièces >> visible=true').first().waitFor();
await page.getByTestId('dossier-piece-1').click();
await page.locator('text=Dossier complet >> visible=true').first().waitFor();
const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
await page.getByTestId('dossier-date').fill(day);
await page.getByTestId('dossier-place').fill('Tribunal de Pointe-Noire, guichet 2');
await page.getByTestId('dossier-save').click();
await page.getByText('Dossier enregistré', { exact: false }).waitFor();
await sleep(300);
await shot('04-dossier-casier');

await browser.close();
console.log('Parcours démarches : OK (sans serveur)');
