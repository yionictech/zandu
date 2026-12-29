/**
 * Espace assureur dans le back-office, de bout en bout, contre une API chargée avec
 * `pnpm db:seed:demo` (assureur 06 900 00 03 ; voir parcours-support.mjs pour les variables).
 *
 *   API_URL=… BO_URL=… SHOTS=./captures DATABASE_URL=… node e2e/parcours-assureur.mjs
 *
 * Une cliente assure sa moto, paie par Mobile Money et déclare un sinistre avec une photo.
 * L'assureur se connecte (SMS + second facteur), ne voit que ses sinistres, accepte avec une
 * franchise, confirme le versement : la cliente est prévenue par SMS à chaque étape.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  API,
  apiLogin,
  e164,
  freshPhone,
  json,
  lastMessage,
  launchBrowser,
  SHOTS,
  sleep,
  totp,
} from '../../mobile/e2e/lib.mjs';

const BO = process.env.BO_URL ?? 'http://localhost:3100';
const INSURER = '06 900 00 03';
const PHOTO = fileURLToPath(
  new URL('../../../db/seeds/demo/images/fer-a-repasser.jpg', import.meta.url),
);
const once = () => ({ 'idempotency-key': randomUUID() });

// 1. La cliente assure sa moto et déclare un sinistre avec une photo (API, comme l'appli).
const buyerPhone = freshPhone('06 5');
const buyer = await apiLogin(e164(buyerPhone));
const sub = await json('POST', '/v1/insurance/policies', buyer, {
  planId: 'moto-tiers',
  insuredName: 'Rodrigue Mbemba',
  insuredPhone: buyerPhone,
  detail: 'PN 7781 AC',
  months: 3,
});
const payment = await json(
  'POST',
  `/v1/checkouts/${sub.checkoutId}/payments`,
  buyer,
  { operator: 'mtn', phone: buyerPhone },
  once(),
);
await json('POST', `/dev/simulator/collections/${payment.id}/approve`);
let policy;
for (let i = 0; i < 40 && !policy?.certificateNumber; i++) {
  await sleep(500);
  policy = (await json('GET', '/v1/insurance/policies', buyer)).items.find(
    (p) => p.id === sub.policyId,
  );
}
if (!policy?.certificateNumber) throw new Error('Contrat non activé après le paiement');
const body = await readFile(PHOTO);
const reserved = await json('POST', '/v1/uploads', buyer, {
  purpose: 'claim_photo',
  contentType: 'image/jpeg',
  sizeBytes: body.length,
});
const put = await fetch(reserved.url.startsWith('http') ? reserved.url : `${API}${reserved.url}`, {
  method: 'PUT',
  headers: { ...reserved.headers, 'content-type': 'image/jpeg' },
  body,
});
if (!put.ok) throw new Error(`Dépôt de la photo refusé : ${put.status}`);
const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
const claim = await json('POST', `/v1/insurance/policies/${policy.id}/claims`, buyer, {
  occurredOn: today,
  description: 'Accrochage avec un taxi au rond-point Lumumba : portière du taxi enfoncée.',
  amount: 180_000,
  photoUploadIds: [reserved.uploadId],
});

// 2. L'assureur se connecte : code SMS, puis second facteur (configuré au premier passage).
const browser = await launchBrowser();
const context = await browser.newContext({
  viewport: { width: 1280, height: 860 },
  locale: 'fr-FR',
});
const page = await context.newPage();
page.on('dialog', (dialog) => void dialog.accept());
const shot = async (name) => {
  await sleep(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  console.log(`📸 ${name}`);
};
await page.goto(`${BO}/connexion`);
await page.getByLabel('Numéro de téléphone').fill(INSURER);
const since = Date.now() - 1000;
await page.getByRole('button', { name: 'Recevoir le code par SMS' }).click();
const otp = await lastMessage(e164(INSURER), 'otp_code', since);
await page.getByLabel(/Code reçu par SMS/).fill(otp.variables.code);
await page.getByRole('button', { name: 'Valider' }).click();
await page.waitForURL(/\/connexion\/(configurer|code)/);
if (page.url().includes('configurer')) {
  await page.getByTestId('totp-secret').waitFor();
  const secret = (await page.getByTestId('totp-secret').innerText()).replace(/\s/g, '');
  await page.getByLabel("Code affiché par l'application").fill(totp(secret));
  await page.getByRole('button', { name: 'Activer et continuer' }).click();
} else {
  throw new Error('Assureur déjà configuré : relancez sur une base fraîche (pnpm db:seed:demo)');
}

// 3. Son espace : les sinistres seulement (pas les files du support).
await page.getByRole('heading', { name: 'Sinistres' }).waitFor();
if (await page.getByRole('link', { name: 'Commandes' }).count())
  throw new Error("L'assureur voit le menu du support");
await page.getByTestId('claims').waitFor();
await shot('01-assureur-sinistres');

// 4. Le sinistre : contrat, déclaration, photo ; acceptation avec une franchise.
await page.goto(`${BO}/sinistres/${claim.id}`);
await page.locator('.gallery img').first().waitFor();
await shot('02-assureur-sinistre');
await page.getByTestId('approved-amount').fill('150000');
await page.getByTestId('decision-note').fill('Franchise de 30 000 FCFA déduite.');
await page.getByRole('button', { name: 'Accepter' }).click();
await page.getByText('Sinistre accepté : le client est prévenu').waitFor();

// 5. Versement Mobile Money fait par l'assureur : référence de l'opération.
await page.getByTestId('payout-reference').fill('MP2612290042');
await page.getByRole('button', { name: 'Indemnité versée' }).click();
await page.getByText('Versement enregistré : le client est prévenu').waitFor();
await shot('03-assureur-indemnise');

// 6. La cliente a été prévenue à chaque étape.
const accepted = await lastMessage(e164(buyerPhone), 'insurance_claim_accepted', since);
const paid = await lastMessage(e164(buyerPhone), 'insurance_claim_paid', since);
if (!accepted.variables.amount.includes('150') || paid.variables.reference !== 'MP2612290042')
  throw new Error('SMS de la cliente inattendus');
const mine = (await json('GET', '/v1/insurance/policies', buyer)).items.find(
  (p) => p.id === policy.id,
);
if (mine.claims[0].status !== 'paid') throw new Error('Sinistre non réglé côté cliente');

await browser.close();
console.log('Parcours assureur : OK');
