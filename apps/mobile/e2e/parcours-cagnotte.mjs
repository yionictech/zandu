/**
 * Tontine et cagnotte dans la démonstration locale (sans serveur) : l'acheteuse ouvre la
 * cagnotte de mariage reçue par code et donne 10 000 FCFA par Mobile Money ; puis, bénéficiaire
 * du tour en cours de la tontine des commerçantes, elle confirme une part reçue et déclare la
 * sienne pour le tour suivant ; enfin elle ouvre sa propre cagnotte et la clôt.
 *
 *   EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_SIMULATOR=1 pnpm export:web && node e2e/serve.mjs &
 *   WEB_URL=http://localhost:8081 SHOTS=./captures-cagnotte node e2e/parcours-cagnotte.mjs
 */
import { launchBrowser, phone as openPhone, sleep, WEB } from './lib.mjs';

const browser = await launchBrowser();
const { page, shot } = await openPhone(browser);
page.on('dialog', (d) => void d.accept());
await page.goto(`${WEB}/compte`);
await page.getByTestId('demo-buyer').last().click();
await sleep(500);

// 1. Accueil › Tontine et cagnotte : le code de la cagnotte reçue
await page.goto(`${WEB}/`);
await page.getByTestId('service-cagnotte').click();
await page.getByTestId('pots-code').waitFor();
await page.getByTestId('tontine-Tontine des commerçantes du Grand Marché').waitFor();
await sleep(400);
await shot('01-cagnotte-accueil');
await page.getByTestId('pots-code').fill('grace7');
await page.getByTestId('pots-open').click();
await page.getByTestId('pot-collected').waitFor();
const before = await page.getByTestId('pot-collected').textContent();
if (!/185\s?000/.test(before)) throw new Error(`Collecte inattendue : ${before}`);
await page.getByTestId('pot-amount-10000').click();
await page.getByTestId('pot-message').fill('Tous nos vœux, Prisca');
await sleep(300);
await shot('02-cagnotte-don');
await page.getByTestId('pot-give').click();
await page.getByTestId('payment-pay').click();
await page.getByTestId('payment-success').waitFor({ timeout: 20_000 });
await shot('03-cagnotte-paye');
await page.getByTestId('payment-track').click();
await page.getByText('« Tous nos vœux, Prisca »').waitFor({ timeout: 10_000 });
const after = await page.getByTestId('pot-collected').textContent();
if (!/195\s?000/.test(after)) throw new Error(`Collecte après le don : ${after}`);
await shot('04-cagnotte-apres');

// 2. Tontine : confirmer la part de Brice (tour en cours), déclarer la sienne (tour suivant)
await page.goto(`${WEB}/cagnotte`);
await page.getByTestId('tontine-Tontine des commerçantes du Grand Marché').click();
await page.getByTestId('tontine-round-1').waitFor();
await sleep(400);
await shot('05-tontine-calendrier');
await page.getByTestId('tontine-confirm-Brice M.').click();
await page.getByTestId('tontine-confirm-Brice M.').waitFor({ state: 'detached', timeout: 10_000 });
await page.getByTestId('tontine-reference').fill('MP-7781');
await page.getByTestId('tontine-declare').click();
await page.getByText('Reçu confirmé').first().waitFor({ timeout: 10_000 });
await sleep(400);
await shot('06-tontine-confirme');

// 3. Sa propre cagnotte : ouverte, puis close
await page.goto(`${WEB}/cagnotte/nouvelle`);
await page.getByTestId('pot-purpose-anniversaire').click();
await page.getByTestId('pot-title').fill('Les 60 ans de Maman Odile');
await page.getByTestId('pot-days-14').click();
await sleep(300);
await shot('07-cagnotte-nouvelle');
await page.getByTestId('pot-create').click();
await page.getByTestId('pot-code').waitFor();
await shot('08-cagnotte-mienne');
await page.getByTestId('pot-close').click();
await page.getByText('Cagnotte close').first().waitFor({ timeout: 10_000 });
await shot('09-cagnotte-close');

await browser.close();
console.log('Parcours tontine et cagnotte : OK');
