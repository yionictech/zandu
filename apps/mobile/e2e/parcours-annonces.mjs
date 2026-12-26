/**
 * Petites annonces dans la démonstration locale (sans serveur) : l'acheteuse parcourt les
 * annonces, publie la sienne avec une photo ; la vendeuse la trouve et lui écrit ; l'acheteuse
 * répond depuis « Mes annonces et messages », puis ferme l'annonce.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-annonces node e2e/parcours-annonces.mjs
 */
import { fileURLToPath } from 'node:url';
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const PHOTO = fileURLToPath(
  new URL('../../../db/seeds/demo/images/fer-a-repasser.jpg', import.meta.url),
);
const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
const as = async (role, path) => {
  await page.goto(`${WEB}/compte`);
  await page.getByTestId(`demo-${role}`).last().click();
  await sleep(500);
  if (path) await page.goto(`${WEB}${path}`);
};

// 1. Les annonces de la ville, par genre
await as('buyer', '/');
await page.getByTestId('service-listings').click();
await page
  .getByTestId(/^listing-[0-9a-f-]{36}$/)
  .first()
  .waitFor();
await sleep(500);
await shot('01-annonces-liste');
await page.getByTestId('listing-kind-housing').click();
await page.getByText('Studio meublé', { exact: false }).first().click();
await page.getByTestId('listing-title').waitFor();
await sleep(500);
await shot('02-annonces-studio');

// 2. Publier une annonce avec photo
await page.goto(`${WEB}/annonces/nouvelle`);
await page.getByTestId('listing-new-kind-item').click();
await page.getByTestId('listing-new-title').fill('Fer à repasser à vapeur');
await page
  .getByTestId('listing-new-description')
  .fill('Fer à vapeur 2 200 W, très peu servi, avec sa boîte.');
await page.getByTestId('listing-new-price').fill('9000');
await page.getByTestId(/^listing-new-zone-Tié-Tié/).click();
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.getByTestId('photo-library').click(),
]);
await chooser.setFiles(PHOTO);
await page.getByTestId('photo-uploading').waitFor({ state: 'detached', timeout: 15_000 });
await sleep(300);
await shot('03-annonces-publier');
await page.getByTestId('listing-send').click();
await page.getByTestId('listing-title').getByText('Fer à repasser').waitFor();
const listingId = page.url().split('/').pop();

// 3. La vendeuse trouve l'annonce et écrit
await as('seller', `/annonces/${listingId}`);
await page.getByTestId('listing-write').click();
await page.getByTestId('listing-message-input').fill('Bonjour, je le prends à 8 000 FCFA ?');
await page.getByTestId('listing-message-send').click();
await page.getByTestId('listing-message-mine').waitFor();

// 4. L'acheteuse répond depuis ses messages, sans voir de numéro
await as('buyer', '/annonces/mes-annonces');
await page.getByTestId('listing-conversation').first().click();
await page.getByTestId('listing-message-theirs').waitFor();
await page
  .getByTestId('listing-message-input')
  .fill('D’accord, rendez-vous au marché Tié-Tié à 16 h.');
await page.getByTestId('listing-message-send').click();
await page.getByTestId('listing-message-mine').waitFor();
await sleep(300);
const body = await page.textContent('body');
if (/\+242|06 ?\d{3}/.test(body)) throw new Error('Un numéro apparaît dans la conversation');
await shot('04-annonces-messages');

// 5. Vendu : l'acheteuse ferme l'annonce
await page.goto(`${WEB}/annonces/${listingId}`);
await page.getByTestId('listing-close').click();
await page.getByText('Fermée').first().waitFor();
await shot('05-annonces-fermee');

await browser.close();
console.log('Parcours petites annonces : OK (sans serveur)');
