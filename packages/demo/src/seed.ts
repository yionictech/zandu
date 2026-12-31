import { DemoApi, DEMO_RIDER_PHONE, type EngineDeps } from './engine.js';
import { CATEGORY_BY_SLUG, LUMUMBA, MVOUMVOU, TIE_TIE } from './reference.js';
import type { components } from '@zandu/api-client';
import { congoDate, type FarmUnit } from '@zandu/domain';
import type { DemoState, DShop, DUser } from './state.js';

type S = components['schemas'];

/**
 * Données de départ de la démonstration : les trois boutiques et douze produits de
 * db/seeds/demo, un acheteur, un livreur, et quelques commandes déjà passées pour que chaque
 * espace ait quelque chose à montrer dès l'ouverture.
 */
export const DEMO_ACCOUNTS = {
  buyer: {
    phone: '+242066123498',
    name: 'Prisca Nkounkou',
    label: 'acheteuse',
    detail: 'Prisca Nkounkou',
  },
  seller: {
    phone: '+242061000001',
    name: 'Grâce Mabiala',
    label: 'vendeuse',
    detail: 'Grâce Mabiala · Mama Grâce Électro',
  },
  rider: {
    phone: DEMO_RIDER_PHONE,
    name: 'Junior Mavoungou',
    label: 'livreur',
    detail: 'Junior Mavoungou · Coursiers Ponténégrins',
  },
  artisan: {
    phone: '+242061000005',
    name: 'Jean-Pierre Malonga',
    label: 'artisan',
    detail: 'Jean-Pierre Malonga · Malonga Services (plomberie, coiffure)',
  },
  bus: {
    phone: '+242061000006',
    name: 'Patrick Ngoma',
    label: 'compagnie de bus',
    detail: 'Patrick Ngoma · Trans-Kouilou Express (billets de bus)',
  },
  events: {
    phone: '+242061000011',
    name: 'Clarisse Mpassi',
    label: 'organisatrice',
    detail: 'Clarisse Mpassi · Mwinda Événements (billetterie, contrôle à l’entrée)',
  },
  hotel: {
    phone: '+242061000012',
    name: 'Bernadette Loubaki',
    label: 'hôtesse',
    detail: 'Bernadette Loubaki · Maison d’hôtes Les Manguiers (réservations, arrivées)',
  },
  rental: {
    phone: '+242061000014',
    name: 'Hervé Makosso',
    label: 'loueur',
    detail: 'Hervé Makosso · Kouilou Location (véhicules, retrait et retour)',
  },
  tutor: {
    phone: '+242061000015',
    name: 'Florence Ndinga',
    label: 'professeure',
    detail: 'Florence Ndinga · Cours Réussite (maths et physique, séances faites)',
  },
  driver: {
    phone: '+242061000018',
    name: 'Arsène Mavoungou',
    label: 'conducteur',
    detail: 'Arsène Mavoungou · covoiturage Pointe-Noire – Dolisie – Brazzaville',
  },
  farm: {
    phone: '+242061000017',
    name: 'Marcelline Bakala',
    label: 'productrice',
    detail: 'Marcelline Bakala · Les Champs de Loudima (récoltes, marché du samedi)',
  },
  clinic: {
    phone: '+242061000016',
    name: 'Dr Didier Okemba',
    label: 'médecin',
    detail: 'Dr Didier Okemba · Cabinet médical Les Palmiers (agenda, consultations)',
  },
  pressing: {
    phone: '+242061000010',
    name: 'Albertine Bouanga',
    label: 'pressing',
    detail: 'Albertine Bouanga · Pressing Le Bon Pli (collecte et retour du linge)',
  },
  train: {
    phone: '+242061000020',
    name: 'Hervé Ibara',
    label: 'train',
    detail: 'Hervé Ibara · Rail Océan Express (billets de train Pointe-Noire – Brazzaville)',
  },
  wholesale: {
    phone: '+242061000019',
    name: 'Bertrand Ngoma',
    label: 'grossiste',
    detail: 'Bertrand Ngoma · Dépôt du Grand Marché (réassort au carton)',
  },
  pharmacy: {
    phone: '+242061000007',
    name: 'Dr Estelle Moukoko',
    label: 'pharmacienne',
    detail: 'Dr Estelle Moukoko · Pharmacie de Tié-Tié (gardes)',
  },
} as const;

const SHOPS = [
  {
    key: 'electro',
    phone: '+242061000001',
    owner: 'Grâce Mabiala',
    name: 'Mama Grâce Électro',
    operator: 'mtn',
    categories: ['telephones', 'informatique', 'maison'],
  },
  {
    key: 'pagnes',
    phone: '+242061000002',
    owner: 'Mireille Loemba',
    name: 'Pagnes & Style de Tié-Tié',
    operator: 'mtn',
    categories: ['mode', 'beaute'],
  },
  {
    key: 'saveurs',
    phone: '+242051000003',
    owner: 'Albert Mbemba',
    name: 'Saveurs du Kouilou',
    operator: 'airtel',
    categories: ['alimentation'],
  },
  {
    key: 'resto',
    phone: '+242061000004',
    owner: 'Clarisse Ntsimba',
    name: 'Chez Maman Clarisse',
    operator: 'mtn',
    categories: ['repas'],
  },
  {
    key: 'artisan',
    phone: '+242061000005',
    owner: 'Jean-Pierre Malonga',
    name: 'Malonga Services',
    operator: 'airtel',
    categories: ['services-domicile'],
  },
  {
    key: 'bus',
    phone: '+242061000006',
    owner: 'Patrick Ngoma',
    name: 'Trans-Kouilou Express',
    operator: 'mtn',
    categories: [],
  },
  {
    key: 'pharma',
    phone: '+242061000007',
    owner: 'Estelle Moukoko',
    name: 'Pharmacie de Tié-Tié',
    operator: 'mtn',
    categories: ['sante'],
  },
  {
    key: 'pharma2',
    phone: '+242061000008',
    owner: 'Hervé Batantou',
    name: 'Pharmacie du Rond-Point Lumumba',
    operator: 'airtel',
    categories: ['sante'],
  },
  {
    key: 'depot',
    phone: '+242061000009',
    owner: 'Rodrigue Ibara',
    name: 'Dépôt Gaz et Eau de Mvoumvou',
    operator: 'mtn',
    categories: ['gaz', 'eau'],
  },
  {
    key: 'events',
    phone: '+242061000011',
    owner: 'Clarisse Mpassi',
    name: 'Mwinda Événements',
    operator: 'mtn',
    categories: ['evenements'],
  },
  {
    key: 'hotel',
    phone: '+242061000012',
    owner: 'Bernadette Loubaki',
    name: 'Maison d’hôtes Les Manguiers',
    operator: 'mtn',
    categories: ['hebergement'],
  },
  {
    key: 'hotel2',
    phone: '+242061000013',
    owner: 'Serge Tchibinda',
    name: 'Hôtel de la Pointe',
    operator: 'airtel',
    categories: ['hebergement'],
  },
  {
    key: 'rental',
    phone: '+242061000014',
    owner: 'Hervé Makosso',
    name: 'Kouilou Location',
    operator: 'mtn',
    categories: ['location-vehicules'],
  },
  {
    key: 'tutor',
    phone: '+242061000015',
    owner: 'Florence Ndinga',
    name: 'Cours Réussite',
    operator: 'airtel',
    categories: ['cours-soutien-scolaire'],
  },
  {
    key: 'driver',
    phone: '+242061000018',
    owner: 'Arsène Mavoungou',
    name: 'Arsène · covoiturage',
    operator: 'mtn',
    categories: [],
  },
  {
    key: 'farm',
    phone: '+242061000017',
    owner: 'Marcelline Bakala',
    name: 'Les Champs de Loudima',
    operator: 'airtel',
    categories: ['produits-ferme'],
  },
  {
    key: 'clinic',
    phone: '+242061000016',
    owner: 'Dr Didier Okemba',
    name: 'Cabinet médical Les Palmiers',
    operator: 'mtn',
    categories: ['sante-rendez-vous'],
  },
  {
    key: 'train',
    phone: '+242061000020',
    owner: 'Hervé Ibara',
    name: 'Rail Océan Express',
    operator: 'mtn',
    categories: [],
  },
  {
    key: 'wholesale',
    phone: '+242061000019',
    owner: 'Bertrand Ngoma',
    name: 'Dépôt du Grand Marché',
    operator: 'mtn',
    categories: ['alimentation', 'maison'],
  },
  {
    key: 'pressing',
    phone: '+242061000010',
    owner: 'Albertine Bouanga',
    name: 'Pressing Le Bon Pli',
    operator: 'airtel',
    categories: ['pressing'],
  },
] as const;

/** Plats du restaurant de démonstration, avec leurs choix. */
const TAILLE = {
  name: 'Taille',
  choices: [
    { label: 'Normal', extra: 0 },
    { label: 'Grand', extra: 1500 },
  ],
};
const ACCOMPAGNEMENT = {
  name: 'Accompagnement',
  choices: [
    { label: 'Alloco', extra: 0 },
    { label: 'Manioc', extra: 0 },
    { label: 'Riz', extra: 0 },
    { label: 'Frites', extra: 500 },
  ],
};
const bottle = (deposit: number, name = 'Bouteille'): S['DishOptions'][number] => ({
  name,
  choices: [
    { label: 'Échange', extra: 0 },
    { label: 'Consigne', extra: deposit },
  ],
});
const DISH_OPTIONS: Record<string, S['DishOptions']> = {
  // Gaz et eau : « Échange » (le livreur reprend la vide) ou « Consigne » (première bouteille).
  'gaz-6kg': [bottle(12_000)],
  'gaz-12kg': [bottle(18_000)],
  'bidon-eau-19l': [bottle(3_000, 'Bidon')],
  'poulet-dg': [TAILLE, ACCOMPAGNEMENT],
  'poisson-braise': [TAILLE, ACCOMPAGNEMENT],
  'saka-saka': [ACCOMPAGNEMENT],
  'jus-bissap': [
    {
      name: 'Format',
      choices: [
        { label: '50 cl', extra: 0 },
        { label: '1 L', extra: 700 },
      ],
    },
  ],
};

/** Grossiste : unités par carton, minimum de cartons et photo (reprise d'un produit voisin). */
const PACKS: Record<string, { packSize: number; minQuantity: number; photo: string }> = {
  'gros-eau': { packSize: 12, minQuantity: 5, photo: 'pack-eau' },
  'gros-bissap': { packSize: 24, minQuantity: 2, photo: 'jus-bissap' },
  'gros-cafe': { packSize: 24, minQuantity: 2, photo: 'cafe-congo' },
  'gros-gel': { packSize: 48, minQuantity: 1, photo: 'gel-hydroalcoolique' },
  'gros-arachides': { packSize: 25, minQuantity: 2, photo: 'ferme-arachides' },
};

/** Produits de la ferme : unité de vente et récolte il y a quelques jours. */
const HARVESTS: Record<string, { unit: FarmUnit; daysAgo: number }> = {
  'ferme-banane-plantain': { unit: 'regime', daysAgo: 1 },
  'ferme-patate-douce': { unit: 'kg', daysAgo: 2 },
  'ferme-tomates': { unit: 'tas', daysAgo: 0 },
  'ferme-arachides': { unit: 'sac', daysAgo: 12 },
  'ferme-oeufs': { unit: 'douzaine', daysAgo: 0 },
};

const PRODUCTS: Array<
  [
    slug: string,
    shop: string,
    category: string,
    title: string,
    price: number,
    stock: number,
    description: string,
  ]
> = [
  [
    'gros-eau',
    'wholesale',
    'alimentation',
    'Eau minérale 1,5 L, pack de 12',
    3_900,
    200,
    'Pack de 12 bouteilles de 1,5 L. Minimum 5 packs, livrés ensemble.',
  ],
  [
    'gros-bissap',
    'wholesale',
    'alimentation',
    'Jus de bissap 50 cl, carton de 24',
    9_600,
    60,
    'Carton de 24 bouteilles, à revendre 500 FCFA la bouteille. Minimum 2 cartons.',
  ],
  [
    'gros-cafe',
    'wholesale',
    'alimentation',
    'Café moulu du Congo 250 g, carton de 24',
    38_400,
    30,
    'Carton de 24 paquets de 250 g. Minimum 2 cartons.',
  ],
  [
    'gros-gel',
    'wholesale',
    'maison',
    'Gel hydroalcoolique 100 ml, carton de 48',
    28_800,
    25,
    'Carton de 48 flacons de 100 ml.',
  ],
  [
    'gros-arachides',
    'wholesale',
    'alimentation',
    'Arachides décortiquées, sac de 25 kg',
    27_500,
    40,
    'Sac de 25 kg, triées. Minimum 2 sacs.',
  ],
  // Grossiste (prix du carton), puis récoltes du producteur (prix à l'unité du marché), pressing, dépôt gaz et eau,
  // puis pharmacies (les plus anciens).
  [
    'ferme-banane-plantain',
    'farm',
    'produits-ferme',
    'Bananes plantain',
    3500,
    40,
    'Régime de 15 à 20 doigts, mûr dans 3 à 4 jours. Cueilli à Loudima.',
  ],
  [
    'ferme-patate-douce',
    'farm',
    'produits-ferme',
    'Patates douces',
    700,
    150,
    'Chair orange, sans traitement. Vendues au kilo.',
  ],
  [
    'ferme-tomates',
    'farm',
    'produits-ferme',
    'Tomates de plein champ',
    1500,
    60,
    'Tas de 2 kg environ, bien rouges. Pour la sauce comme pour la salade.',
  ],
  [
    'ferme-arachides',
    'farm',
    'produits-ferme',
    'Arachides décortiquées',
    12_000,
    25,
    'Sac de 10 kg, séchées au soleil et triées à la main.',
  ],
  [
    'ferme-oeufs',
    'farm',
    'produits-ferme',
    'Œufs de poules élevées au sol',
    2500,
    30,
    'Plateau de 12 œufs, ramassés chaque matin.',
  ],
  [
    'pressing-chemise',
    'pressing',
    'pressing',
    'Chemise',
    700,
    1000,
    'Lavée, repassée, rendue sur cintre.',
  ],
  [
    'pressing-pantalon',
    'pressing',
    'pressing',
    'Pantalon',
    800,
    1000,
    'Lavé, repassé, pli marqué sur demande.',
  ],
  [
    'pressing-costume',
    'pressing',
    'pressing',
    'Costume deux pièces',
    3500,
    1000,
    'Nettoyage à sec, veste et pantalon.',
  ],
  [
    'pressing-pagne',
    'pressing',
    'pressing',
    'Pagne ou robe en wax',
    1000,
    1000,
    'Lavage doux, couleurs préservées.',
  ],
  [
    'pressing-drap',
    'pressing',
    'pressing',
    'Drap ou housse de couette',
    1500,
    1000,
    'Lavé, séché, plié.',
  ],
  [
    'gaz-6kg',
    'depot',
    'gaz',
    'Gaz butane 6 kg',
    3500,
    30,
    'Recharge livrée chez vous. Échange : le livreur reprend votre bouteille vide. Consigne : première bouteille.',
  ],
  [
    'gaz-12kg',
    'depot',
    'gaz',
    'Gaz butane 12,5 kg',
    6500,
    30,
    'La bouteille de la cuisine familiale. Échange de la vide ou consigne pour une première bouteille.',
  ],
  [
    'bidon-eau-19l',
    'depot',
    'eau',
    'Bidon d’eau minérale 19 L',
    2500,
    40,
    'Pour fontaine. Le livreur reprend le bidon vide (échange) ; sinon consigne du bidon.',
  ],
  [
    'pack-eau',
    'depot',
    'eau',
    'Pack d’eau minérale 6 × 1,5 L',
    2000,
    60,
    'Eau minérale en bouteilles, livrée fraîche si possible.',
  ],
  [
    'paracetamol-500',
    'pharma',
    'sante',
    'Paracétamol 500 mg, boîte de 16',
    1500,
    60,
    'Douleurs et fièvre. Sans ordonnance. Lire la notice ; demandez conseil au pharmacien.',
  ],
  [
    'sels-rehydratation',
    'pharma',
    'sante',
    'Sels de réhydratation orale (SRO), 10 sachets',
    1200,
    40,
    'Diarrhée, déshydratation. Un sachet dans un litre d’eau potable.',
  ],
  [
    'moustiquaire-impregnee',
    'pharma',
    'sante',
    'Moustiquaire imprégnée 2 places',
    6000,
    15,
    'Contre le paludisme. Lit de 2 places, longue durée.',
  ],
  [
    'gel-hydroalcoolique',
    'pharma2',
    'sante',
    'Gel hydroalcoolique 100 ml',
    1000,
    50,
    'Mains propres sans eau ni savon.',
  ],
  [
    'thermometre',
    'pharma2',
    'sante',
    'Thermomètre électronique',
    3500,
    12,
    'Mesure en 60 secondes, bip à la fin.',
  ],
  // Prestations de l'artisan (sur devis), puis plats du restaurant : les plus anciens.
  [
    'plomberie',
    'artisan',
    'services-domicile',
    'Plomberie : fuite, robinet, évier',
    10000,
    99,
    'Déplacement et main-d’œuvre ; pièces en plus, sur devis.',
  ],
  [
    'coiffure',
    'artisan',
    'services-domicile',
    'Coiffure à domicile (tresses)',
    8000,
    99,
    'Tresses, nattes, mèches ; durée selon la coiffure.',
  ],
  // Plats du restaurant d'abord : les plus anciens, l'accueil montre les nouveautés des boutiques.
  ['poulet-dg', 'resto', 'repas', 'Poulet DG', 4000, 40, 'Poulet, plantain mûr, légumes sautés.'],
  [
    'poisson-braise',
    'resto',
    'repas',
    'Poisson braisé',
    5000,
    30,
    'Capitaine braisé, piment et oignons à part.',
  ],
  [
    'saka-saka',
    'resto',
    'repas',
    'Saka-saka au poisson salé',
    3000,
    30,
    'Feuilles de manioc pilées.',
  ],
  ['jus-bissap', 'resto', 'repas', 'Jus de bissap', 1000, 60, 'Fait maison, bien frais.'],
  [
    'samsung-galaxy-a15',
    'electro',
    'telephones',
    'Téléphone Samsung Galaxy A15 128 Go',
    95000,
    8,
    'Écran 6,5 pouces, double SIM, batterie 5 000 mAh. Garantie vendeur 6 mois. Livré avec chargeur.',
  ],
  [
    'ecouteurs-bluetooth',
    'electro',
    'telephones',
    'Écouteurs Bluetooth sans fil',
    12500,
    25,
    'Autonomie 20 h avec le boîtier, réduction de bruit, compatibles Android et iPhone.',
  ],
  [
    'ventilateur-16',
    'electro',
    'maison',
    'Ventilateur sur pied 16 pouces',
    35000,
    12,
    '3 vitesses, oscillation, silencieux. Idéal pour la saison sèche.',
  ],
  [
    'ordinateur-hp-15',
    'electro',
    'informatique',
    'Ordinateur portable HP 15 pouces reconditionné',
    185000,
    3,
    'Core i5, 8 Go de RAM, SSD 256 Go, Windows 11. Testé et garanti 3 mois.',
  ],
  [
    'fer-a-repasser',
    'electro',
    'maison',
    'Fer à repasser vapeur',
    18000,
    10,
    'Semelle céramique, réservoir 300 ml, arrêt automatique.',
  ],
  [
    'pagne-wax',
    'pagnes',
    'mode',
    'Pagne wax 6 yards',
    12000,
    40,
    'Coton 100 %, motifs vifs, 6 yards. Plusieurs modèles disponibles en boutique.',
  ],
  [
    'robe-wax',
    'pagnes',
    'mode',
    'Robe en wax sur mesure',
    25000,
    6,
    'Cousue à vos mesures en 5 jours. Indiquez vos mesures dans la discussion.',
  ],
  [
    'sac-raphia',
    'pagnes',
    'mode',
    'Sac en raphia tressé main',
    15000,
    9,
    'Fabriqué à la main par des artisanes de Pointe-Noire. Doublure en wax.',
  ],
  [
    'sandales-cuir',
    'pagnes',
    'mode',
    'Sandales en cuir artisanales',
    9000,
    15,
    'Cuir véritable, semelle résistante. Pointures 36 à 45.',
  ],
  [
    'beurre-karite',
    'pagnes',
    'beaute',
    'Beurre de karité pur 500 g',
    4500,
    30,
    'Non raffiné, pour la peau et les cheveux.',
  ],
  [
    'cafe-congo',
    'saveurs',
    'alimentation',
    'Café du Congo moulu 500 g',
    6000,
    20,
    'Torréfié localement, mouture moyenne pour cafetière.',
  ],
  [
    'miel-foret',
    'saveurs',
    'alimentation',
    'Miel de forêt 1 L',
    8000,
    14,
    'Miel naturel récolté dans le Mayombe.',
  ],
];

export function emptyState(): DemoState {
  return {
    version: 1,
    users: [],
    sessions: {},
    challenges: [],
    messages: [],
    notifications: [],
    shops: [],
    products: [],
    reviews: [],
    checkouts: [],
    payments: [],
    orders: [],
    payouts: [],
    uploads: {},
  };
}

/** Construit la démonstration au temps `deps.now()`, avec un historique des derniers jours. */
export function createDemoState(deps: EngineDeps): DemoState {
  const real = deps.now;
  let offset = -4 * 86_400_000;
  const clock: EngineDeps = { ...deps, now: () => new Date(real().getTime() + offset) };
  const advance = (minutes: number) => {
    offset += minutes * 60_000;
  };
  const state = emptyState();
  const api = new DemoApi(state, clock);

  const user = (phone: string, fullName: string, roles: DUser['roles']): DUser => {
    const u: DUser = { id: deps.newId(), phone, fullName, roles, notificationsSeenAt: null };
    state.users.push(u);
    return u;
  };
  user(DEMO_ACCOUNTS.buyer.phone, DEMO_ACCOUNTS.buyer.name, ['buyer']);
  user(DEMO_ACCOUNTS.rider.phone, DEMO_ACCOUNTS.rider.name, ['buyer', 'rider']);
  const shopIds: Record<string, string> = {};
  for (const s of SHOPS) {
    const owner = user(s.phone, s.owner, ['buyer', 'seller']);
    const shop: DShop = {
      id: deps.newId(),
      userId: owner.id,
      shopName: s.name,
      slug: `demo-${s.key}`,
      kind: 'individual',
      city: 'Pointe-Noire',
      pickupZoneId: s.key === 'pharma' ? TIE_TIE : s.key === 'depot' ? MVOUMVOU : LUMUMBA,
      payoutPhone: s.phone,
      payoutOperator: s.operator,
      payoutAccountName: s.owner,
      verificationStatus: 'verified',
      isOpen: true,
      defaultPrepMinutes: s.key === 'resto' ? 30 : 60,
      // Le restaurant est ouvert tous les jours ; les boutiques du lundi au samedi.
      openingHours: s.key === 'resto' ? 'Tous les jours 7h-23h' : 'Lun-Sam 8h-19h',
      weeklyHours:
        s.key === 'resto'
          ? Array.from({ length: 7 }, () => ({ open: '07:00', close: '23:00' }))
          : [null, ...Array.from({ length: 6 }, () => ({ open: '08:00', close: '19:00' }))],
      ...(s.key === 'resto' ? { shopType: 'restaurant' as const } : {}),
      ...(s.key === 'artisan' ? { shopType: 'artisan' as const } : {}),
      ...(s.key === 'bus' ? { shopType: 'bus' as const } : {}),
      ...(s.key === 'pressing' ? { shopType: 'pressing' as const } : {}),
      ...(s.key === 'events' ? { shopType: 'events' as const } : {}),
      ...(s.key === 'hotel' || s.key === 'hotel2' ? { shopType: 'hotel' as const } : {}),
      ...(s.key === 'rental' ? { shopType: 'rental' as const } : {}),
      ...(s.key === 'tutor' ? { shopType: 'tutoring' as const } : {}),
      ...(s.key === 'clinic' ? { shopType: 'clinic' as const } : {}),
      ...(s.key === 'farm' ? { shopType: 'farm' as const } : {}),
      ...(s.key === 'driver' ? { shopType: 'carpool' as const } : {}),
      ...(s.key === 'wholesale' ? { shopType: 'wholesale' as const } : {}),
      ...(s.key === 'train' ? { shopType: 'train' as const } : {}),
      ...(s.key === 'pharma' || s.key === 'pharma2' ? { shopType: 'pharmacy' as const } : {}),
      soldCategoryIds: s.categories.map((c) => CATEGORY_BY_SLUG[c]!),
      termsAccepted: true,
      kycDocuments: [],
    };
    state.shops.push(shop);
    shopIds[s.key] = shop.id;
  }
  const productIds: Record<string, string> = {};
  PRODUCTS.forEach(([slug, shop, category, title, price, stock, description], index) => {
    const id = deps.newId();
    productIds[slug] = id;
    const at = new Date(
      clock.now().getTime() - (PRODUCTS.length - index) * 3_600_000,
    ).toISOString();
    state.products.push({
      id,
      sellerId: shopIds[shop]!,
      categoryId: CATEGORY_BY_SLUG[category]!,
      title,
      description,
      price,
      stock,
      condition: slug === 'ordinateur-hp-15' ? 'refurbished' : 'new',
      lowStockThreshold: 3,
      status: 'published',
      city: 'Pointe-Noire',
      // Référence à la photo intégrée : l'état enregistré sur le téléphone reste léger.
      photos: [{ id: deps.newId(), url: `demo-photo:${PACKS[slug]?.photo ?? slug}` }],
      createdAt: at,
      updatedAt: at,
      ...(DISH_OPTIONS[slug] ? { options: DISH_OPTIONS[slug] } : {}),
      ...(PACKS[slug]
        ? { packSize: PACKS[slug].packSize, minQuantity: PACKS[slug].minQuantity }
        : {}),
      ...(HARVESTS[slug]
        ? {
            unit: HARVESTS[slug].unit,
            harvestedAt: congoDate(
              new Date(deps.now().getTime() - HARVESTS[slug].daysAgo * 86_400_000),
            ),
          }
        : {}),
    });
  });
  // Vente directe agricole : la fiche de la productrice (village, marché du samedi).
  state.farms = [
    {
      sellerId: shopIds.farm!,
      village: 'Loudima',
      department: 'Bouenza',
      crops: ['banane', 'legumes', 'arachide', 'oeufs'],
      market: 'Marché Tié-Tié',
      marketDays: [3, 6],
      about:
        'Exploitation familiale à Loudima. Nous cueillons la veille du marché et livrons à Pointe-Noire le mercredi et le samedi.',
    },
  ];
  // Assurances : l'acheteuse a une assurance santé depuis 40 jours, échéance dans 2 jours.
  const dayIso = (days: number) =>
    new Date(deps.now().getTime() + 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  state.insurancePolicies = [
    {
      id: deps.newId(),
      userId: state.users.find((u) => u.phone === DEMO_ACCOUNTS.buyer.phone)!.id,
      planId: 'sante-essentiel',
      insuredName: DEMO_ACCOUNTS.buyer.name,
      insuredPhone: DEMO_ACCOUNTS.buyer.phone,
      detail: null,
      certificateNo: 'ZA-K7PM-3QXD',
      coveredFrom: dayIso(-40),
      paidUntil: dayIso(2),
      cancelledAt: null,
      remindedFor: null,
      createdAt: new Date(deps.now().getTime() - 40 * 86_400_000).toISOString(),
      // Un sinistre déjà réglé il y a quelques jours : consultation et analyses.
      claims: [
        {
          id: deps.newId(),
          occurredOn: dayIso(-6),
          description: 'Consultation au centre de santé et analyses de sang pour une forte fièvre.',
          amount: 18_000,
          status: 'paid',
          photos: [],
          approvedAmount: 12_600,
          decisionNote: 'Pris en charge à 70 % selon la formule Santé essentiel.',
          decidedAt: new Date(deps.now().getTime() - 4 * 86_400_000).toISOString(),
          paidAt: new Date(deps.now().getTime() - 3 * 86_400_000).toISOString(),
          payoutReference: 'MP26121904',
          createdAt: new Date(deps.now().getTime() - 5 * 86_400_000).toISOString(),
        },
      ],
    },
  ];
  // Démarches : l'acheteuse prépare son passeport (rendez-vous dans 3 jours à 9 h, Brazzaville).
  const passportDay = new Date(deps.now().getTime() + 3 * 86_400_000 + 3_600_000);
  state.procedures = [
    {
      id: deps.newId(),
      userId: state.users.find((u) => u.phone === DEMO_ACCOUNTS.buyer.phone)!.id,
      procedureId: 'passeport',
      piecesDone: [
        'Copie intégrale d’acte de naissance',
        'Carte nationale d’identité',
        'Photos d’identité',
      ],
      appointmentAt: new Date(
        Date.UTC(
          passportDay.getUTCFullYear(),
          passportDay.getUTCMonth(),
          passportDay.getUTCDate(),
          8,
        ),
      ).toISOString(),
      place: 'Direction de l’émigration, guichet passeports',
      notes: 'Demander le reçu des frais à la banque avant le rendez-vous.',
      status: 'open',
      remindedAt: null,
      createdAt: new Date(deps.now().getTime() - 2 * 86_400_000).toISOString(),
    },
  ];

  const home = (recipientName: string, phone: string) => ({
    mode: 'home',
    zoneId: TIE_TIE,
    recipientName,
    phone,
    landmark: "Tié-Tié, derrière l'école Saint-Pierre, portail bleu",
    location: { lat: -4.7612, lng: 11.8735, accuracy: 20 },
  });
  const buyer = DEMO_ACCOUNTS.buyer;
  const seller = state.users.find((u) => u.phone === DEMO_ACCOUNTS.seller.phone)!;
  const sellerToken = api.signIn(seller);
  // L'acheteuse a été invitée par la vendeuse : sa première commande terminée leur rapporte
  // le bonus de parrainage (points fidélité visibles dès l'ouverture de la démonstration).
  seller.referralCode = 'GRACE482';
  state.users.find((u) => u.phone === buyer.phone)!.referredBy = seller.id;
  const pagnes = state.users.find((u) => u.phone === '+242061000002')!;
  const pagnesToken = api.signIn(pagnes);
  const rider = state.users.find((u) => u.phone === DEMO_ACCOUNTS.rider.phone)!;
  const riderToken = api.signIn(rider);
  const call = (token: string, method: string, path: string, body: unknown = null) => {
    const res = api.handle({ method, path, query: new URLSearchParams(), token, body });
    if (res.status >= 400) throw new Error(`${method} ${path} : ${JSON.stringify(res.body)}`);
    return res.body as Record<string, unknown>;
  };
  /** Une commande menée jusqu'à la remise, par le vendeur et le livreur de démonstration. */
  const deliver = (orderId: string, token: string) => {
    call(token, 'POST', `/v1/seller/orders/${orderId}/accept`, { readyInMinutes: 30 });
    advance(35);
    call(token, 'POST', `/v1/seller/orders/${orderId}/ready`);
    advance(20);
    const mission = call(riderToken, 'GET', `/v1/rider/deliveries/${orderId}`);
    call(token, 'POST', `/v1/seller/orders/${orderId}/rider-pickup`, { code: mission.pickupCode });
    call(riderToken, 'POST', `/v1/rider/deliveries/${orderId}/pickup`);
    advance(25);
    const order = state.orders.find((o) => o.id === orderId)!;
    call(riderToken, 'POST', `/v1/rider/deliveries/${orderId}/handover`, {
      code: order.handoverCode,
    });
  };

  // Il y a quatre jours : un pagne, livré, confirmé et noté.
  const pagne = api.placeOrder(
    buyer.phone,
    [{ productId: productIds['pagne-wax']!, quantity: 2 }],
    home(buyer.name, buyer.phone),
  );
  advance(10);
  deliver(pagne, pagnesToken);
  advance(60);
  call(
    api.signIn(state.users.find((u) => u.phone === buyer.phone)!),
    'POST',
    `/v1/orders/${pagne}/confirm-receipt`,
  );
  const pagneOrder = state.orders.find((o) => o.id === pagne)!;
  call(
    api.signIn(state.users.find((u) => u.phone === buyer.phone)!),
    'POST',
    `/v1/order-items/${pagneOrder.items[0]!.itemId}/review`,
    {
      rating: 5,
      comment: 'Tissu de belle qualité, couleurs comme sur la photo. Livré à l’heure.',
      tags: ['conforme', 'livreur_ponctuel'],
    },
  );

  // Il y a deux jours : des écouteurs et un ventilateur, livrés et terminés (vente de Mama Grâce).
  advance(2 * 24 * 60);
  const autre = user('+242055443322', 'Christelle Ngoma', ['buyer']);
  const ecouteurs = api.placeOrder(
    autre.phone,
    [{ productId: productIds['ecouteurs-bluetooth']!, quantity: 1 }],
    home(autre.fullName!, autre.phone),
  );
  deliver(ecouteurs, sellerToken);
  advance(30);
  call(api.signIn(autre), 'POST', `/v1/orders/${ecouteurs}/confirm-receipt`);
  const ecouteursOrder = state.orders.find((o) => o.id === ecouteurs)!;
  call(api.signIn(autre), 'POST', `/v1/order-items/${ecouteursOrder.items[0]!.itemId}/review`, {
    rating: 4,
    comment: 'Bon son, la batterie tient bien.',
    tags: ['conforme'],
  });

  // Ce matin chez Mama Grâce : un ventilateur prêt, que le livreur doit venir chercher, et un
  // téléphone payé par Prisca, à accepter.
  offset = -3 * 3_600_000;
  const ventilo = api.placeOrder(
    autre.phone,
    [{ productId: productIds['ventilateur-16']!, quantity: 1 }],
    home(autre.fullName!, autre.phone),
  );
  advance(15);
  call(sellerToken, 'POST', `/v1/seller/orders/${ventilo}/accept`, { readyInMinutes: 60 });
  advance(55);
  call(sellerToken, 'POST', `/v1/seller/orders/${ventilo}/ready`);
  advance(90);
  api.placeOrder(
    buyer.phone,
    [{ productId: productIds['samsung-galaxy-a15']!, quantity: 1 }],
    home(buyer.name, buyer.phone),
  );

  // Petites annonces de particuliers.
  const vendeurScooter = user('+242069876543', 'Patrick Bouanga', ['buyer']);
  const at = (hoursAgo: number) => new Date(real().getTime() - hoursAgo * 3_600_000).toISOString();
  const listing = (
    userId: string,
    hoursAgo: number,
    l: Pick<
      NonNullable<DemoState['listings']>[number],
      'kind' | 'title' | 'description' | 'price' | 'pricePeriod' | 'zoneId' | 'photos'
    >,
  ) => ({
    id: deps.newId(),
    userId,
    ...l,
    status: 'active' as const,
    closeReason: null,
    reporters: [],
    expiresAt: new Date(Date.parse(at(hoursAgo)) + 30 * 86_400_000).toISOString(),
    createdAt: at(hoursAgo),
  });
  state.listings = [
    listing(autre.id, 2, {
      kind: 'housing',
      title: 'Studio meublé à Tié-Tié, près du marché',
      description:
        'Studio avec douche intérieure, eau et électricité, cour fermée. Libre tout de suite. Caution de deux mois.',
      price: 60_000,
      pricePeriod: 'month',
      zoneId: TIE_TIE,
      photos: ['demo-photo:studio-tie-tie'],
    }),
    listing(vendeurScooter.id, 5, {
      kind: 'vehicle',
      title: 'Scooter 125 cm³ en bon état',
      description: 'Scooter de 2022, 18 000 km, papiers à jour, vidange faite. Visible à Lumumba.',
      price: 450_000,
      pricePeriod: 'once',
      zoneId: LUMUMBA,
      photos: ['demo-photo:scooter-occasion'],
    }),
    listing(state.users.find((u) => u.phone === DEMO_ACCOUNTS.seller.phone)!.id, 20, {
      kind: 'job',
      title: 'Vendeuse en boutique d’électroménager',
      description:
        'Mama Grâce Électro cherche une vendeuse sérieuse, du lundi au samedi, 8 h - 18 h. Expérience de la vente appréciée.',
      price: 80_000,
      pricePeriod: 'month',
      zoneId: LUMUMBA,
      photos: [],
    }),
    listing(autre.id, 30, {
      kind: 'item',
      title: 'Ventilateur sur pied, peu servi',
      description:
        'Ventilateur 16 pouces, trois vitesses, acheté il y a six mois. Cause déménagement.',
      price: 12_000,
      pricePeriod: 'once',
      zoneId: TIE_TIE,
      photos: ['demo-photo:ventilateur-16'],
    }),
  ];

  // Billets de bus : horaires réguliers de la compagnie (départs créés jour par jour).
  const gare = 'Gare routière du Grand Marché, Pointe-Noire';
  const mikalou = 'Agence de Mikalou, Brazzaville';
  const schedule = (
    fromCity: string,
    toCity: string,
    time: string,
    durationMinutes: number,
    fare: number,
    departurePoint: string,
    seats = 70,
  ) => ({
    sellerId: shopIds.bus!,
    fromCity,
    toCity,
    time,
    durationMinutes,
    fare,
    seats,
    busLabel: seats > 30 ? 'Car climatisé 70 places' : 'Minibus 18 places',
    departurePoint,
  });
  state.busSchedules = [
    schedule('Pointe-Noire', 'Brazzaville', '06:00', 600, 12_000, gare),
    schedule('Pointe-Noire', 'Brazzaville', '14:00', 600, 12_000, gare),
    schedule('Brazzaville', 'Pointe-Noire', '06:30', 600, 12_000, mikalou),
    schedule('Brazzaville', 'Pointe-Noire', '15:00', 600, 12_000, mikalou),
    schedule('Pointe-Noire', 'Dolisie', '07:00', 240, 6_000, gare, 18),
    schedule('Pointe-Noire', 'Dolisie', '13:00', 240, 6_000, gare, 18),
    schedule('Dolisie', 'Pointe-Noire', '08:00', 240, 6_000, 'Gare routière de Dolisie', 18),
    schedule('Brazzaville', 'Dolisie', '07:00', 420, 9_000, mikalou),
    schedule('Dolisie', 'Brazzaville', '07:30', 420, 9_000, 'Gare routière de Dolisie'),
  ];
  // Covoiturage : le conducteur fait l'aller-retour vers Dolisie et monte à Brazzaville.
  const ride = (
    fromCity: string,
    toCity: string,
    time: string,
    durationMinutes: number,
    fare: number,
    seats: number,
    departurePoint: string,
  ) => ({
    sellerId: shopIds.driver!,
    mode: 'carpool' as const,
    fromCity,
    toCity,
    time,
    durationMinutes,
    fare,
    seats,
    busLabel: 'Berline grise climatisée · 1 bagage par personne',
    departurePoint,
  });
  state.busSchedules.push(
    ride(
      'Pointe-Noire',
      'Dolisie',
      '06:30',
      180,
      5_000,
      3,
      'Rond-point Lumumba, devant la pharmacie',
    ),
    ride('Dolisie', 'Pointe-Noire', '16:00', 180, 5_000, 3, 'Station-service du centre, Dolisie'),
    ride(
      'Pointe-Noire',
      'Brazzaville',
      '05:00',
      540,
      15_000,
      4,
      'Rond-point Lumumba, devant la pharmacie',
    ),
  );
  // Train : un départ par classe (1re : 2 voitures A de 40 places ; 2e : 5 voitures B de 80).
  const train = (
    fromCity: string,
    toCity: string,
    time: string,
    durationMinutes: number,
    fares: [first: number, second: number],
    departurePoint: string,
  ) =>
    (['first', 'second'] as const).map((travelClass) => ({
      sellerId: shopIds.train!,
      mode: 'train' as const,
      travelClass,
      fromCity,
      toCity,
      time,
      durationMinutes,
      fare: travelClass === 'first' ? fares[0] : fares[1],
      seats: travelClass === 'first' ? 80 : 400,
      busLabel: travelClass === 'first' ? 'Océan Express · voitures climatisées' : 'Océan Express',
      departurePoint,
    }));
  const gareCfPn = 'Gare centrale de Pointe-Noire';
  const gareCfBzv = 'Gare de Brazzaville (centre-ville)';
  state.busSchedules.push(
    ...train('Pointe-Noire', 'Brazzaville', '07:00', 780, [25_000, 15_000], gareCfPn),
    ...train('Brazzaville', 'Pointe-Noire', '07:30', 780, [25_000, 15_000], gareCfBzv),
    ...train('Pointe-Noire', 'Dolisie', '15:00', 240, [9_000, 5_000], gareCfPn),
    ...train('Dolisie', 'Pointe-Noire', '06:00', 240, [9_000, 5_000], 'Gare de Dolisie'),
    ...train('Pointe-Noire', 'Nkayi', '07:00', 390, [13_000, 8_000], gareCfPn),
  );

  // Billetterie : un concert ce soir (contrôle à l'entrée ouvert), puis un match, un festival,
  // une conférence. Heures de Brazzaville (UTC+1).
  const eventAt = (days: number, hour: number) => {
    const local = new Date(real().getTime() + 3_600_000 + days * 86_400_000);
    return new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour - 1),
    ).toISOString();
  };
  const soon = new Date(real().getTime() + 3 * 3_600_000);
  soon.setUTCMinutes(0, 0, 0);
  const tiers = (...list: Array<[string, number, number]>) =>
    list.map(([name, price, quota]) => ({ id: deps.newId(), name, price, quota }));
  state.events = [
    {
      title: 'Nuit de la rumba',
      description:
        'Trois orchestres de Pointe-Noire et de Brazzaville, de la rumba d’hier à celle d’aujourd’hui. Ouverture des portes une heure avant.',
      category: 'concert' as const,
      city: 'Pointe-Noire' as const,
      venue: 'Esplanade de la Côte sauvage',
      startsAt: soon.toISOString(),
      poster: 'demo-photo:event-rumba',
      tiers: tiers(['Standard', 5_000, 400], ['VIP (place assise)', 20_000, 40]),
    },
    {
      title: 'Derby : Lions de Tié-Tié contre Requins de la Côte',
      description: 'Le derby de la ville, en championnat régional. Tribunes couvertes en VIP.',
      category: 'sport' as const,
      city: 'Pointe-Noire' as const,
      venue: 'Stade municipal de Pointe-Noire',
      startsAt: eventAt(4, 16),
      poster: 'demo-photo:event-derby',
      tiers: tiers(['Pelouse', 1_500, 3_000], ['Tribune', 3_000, 800], ['VIP', 10_000, 60]),
    },
    {
      title: 'Festival des contes du Kouilou',
      description:
        'Conteurs, musique et danse pour toute la famille, deux scènes, restauration sur place.',
      category: 'festival' as const,
      city: 'Brazzaville' as const,
      venue: 'Jardin des arts de Bacongo',
      startsAt: eventAt(9, 15),
      poster: 'demo-photo:event-contes',
      tiers: tiers(['Adulte', 3_000, 500], ['Enfant (moins de 12 ans)', 1_000, 300]),
    },
    {
      title: 'Forum des jeunes entrepreneurs',
      description:
        'Témoignages, ateliers sur le Mobile Money et le commerce en ligne, rencontres avec des financeurs.',
      category: 'conference' as const,
      city: 'Brazzaville' as const,
      venue: 'Salle des fêtes de Poto-Poto',
      startsAt: eventAt(12, 9),
      poster: 'demo-photo:event-forum',
      tiers: tiers(['Entrée', 2_000, 250]),
    },
  ].map((e) => ({
    ...e,
    id: deps.newId(),
    sellerId: shopIds.events!,
    status: 'scheduled' as const,
    cancelReason: null,
  }));
  state.eventTickets = [];

  // Hôtels : une maison d'hôtes et un hôtel de Pointe-Noire (fictifs), réception 24 h sur 24.
  const room = (
    name: string,
    description: string,
    guests: number,
    price: number,
    quantity: number,
    photo: string,
  ) => ({
    id: deps.newId(),
    name,
    description,
    guests,
    price,
    quantity,
    photo: `demo-photo:${photo}`,
    active: true,
  });
  state.hotels = [
    {
      sellerId: shopIds.hotel!,
      kind: 'guesthouse',
      address: 'Rue des Manguiers, quartier Mpita, Pointe-Noire',
      landmark: 'Derrière l’école Saint-Pierre, portail vert',
      description:
        'Six chambres dans une maison familiale au calme, jardin ombragé, petit-déjeuner congolais servi sur la terrasse.',
      amenities: ['wifi', 'clim', 'eau_chaude', 'petit_dejeuner', 'groupe'],
      rooms: [
        room('Chambre double', 'Lit de 160, salle d’eau privée.', 2, 25_000, 4, 'room-double'),
        room(
          'Chambre simple',
          'Lit de 120, ventilateur et climatisation.',
          1,
          15_000,
          2,
          'room-simple',
        ),
      ],
    },
    {
      sellerId: shopIds.hotel2!,
      kind: 'hotel',
      address: 'Boulevard du Bord de mer, Pointe-Noire',
      landmark: 'Face à la Côte sauvage',
      description: 'Hôtel de 30 chambres face à l’océan, restaurant, piscine, parking gardé.',
      amenities: ['wifi', 'clim', 'eau_chaude', 'parking', 'groupe', 'piscine', 'tv'],
      rooms: [
        room('Chambre supérieure', 'Lit de 180, vue sur l’océan.', 2, 45_000, 20, 'room-suite'),
        room(
          'Chambre familiale',
          'Deux lits doubles, pour 4 personnes.',
          4,
          65_000,
          6,
          'room-famille',
        ),
      ],
    },
  ];

  // Location de voitures : un loueur fictif, quatre véhicules (noms génériques, sans marque).
  const vehicle = (
    name: string,
    category: S['VehicleCategory'],
    seats: number,
    price: number,
    driver: S['DriverOption'],
    driverPrice: number,
    deposit: number,
    description: string,
    photo: string,
    automatic = false,
  ) => ({
    id: deps.newId(),
    name,
    category,
    seats,
    automatic,
    airCon: true,
    description,
    price,
    driver,
    driverPrice,
    deposit,
    photo: `demo-photo:${photo}`,
    active: true,
  });
  state.rentals = [
    {
      sellerId: shopIds.rental!,
      address: 'Avenue Charles de Gaulle, Lumumba, Pointe-Noire',
      landmark: 'À côté de la station-service, grand portail gris',
      conditions:
        'Permis B de plus de 2 ans, pièce d’identité. Caution en espèces ou Mobile Money au retrait, rendue au retour. Carburant à la charge du client.',
      vehicles: [
        vehicle(
          'Berline climatisée',
          'berline',
          5,
          30_000,
          'optional',
          10_000,
          100_000,
          'Idéale en ville, coffre spacieux.',
          'car-berline',
        ),
        vehicle(
          '4x4 SUV 7 places',
          'suv',
          7,
          55_000,
          'optional',
          12_000,
          200_000,
          'Pour les pistes et les longs trajets (Dolisie, Brazzaville).',
          'car-suv',
          true,
        ),
        vehicle(
          'Minibus 15 places',
          'minibus',
          15,
          80_000,
          'always',
          15_000,
          0,
          'Mariages, sorties en groupe : loué avec son chauffeur.',
          'car-minibus',
        ),
        vehicle(
          'Pick-up double cabine',
          'pickup',
          5,
          45_000,
          'no',
          0,
          150_000,
          'Déménagements et marchandises, benne bâchée.',
          'car-pickup',
        ),
      ],
    },
  ];

  // Cagnotte et tontine : l'acheteuse est invitée à une cagnotte de mariage, et elle est la
  // bénéficiaire du tour en cours de la tontine des commerçantes (deux parts à confirmer).
  const realNow = deps.now();
  const when = (days: number, hours = 0) =>
    new Date(realNow.getTime() + days * 86_400_000 + hours * 3_600_000).toISOString();
  const dayOf = (days: number) => congoDate(new Date(realNow.getTime() + days * 86_400_000));
  const prisca = state.users.find((u) => u.phone === DEMO_ACCOUNTS.buyer.phone)!;
  const grace = user('+242061000021', 'Grâce Loemba', ['buyer']);
  const clarisse = user('+242061000022', 'Clarisse Mavoungou', ['buyer']);
  const brice = user('+242061000023', 'Brice Malonga', ['buyer']);
  const josephine = user('+242061000024', 'Joséphine Tchicaya', ['buyer']);
  const gifts: Array<[string | null, number, string | null, number]> = [
    ['Clarisse M.', 25_000, 'Tous nos vœux de bonheur !', -6],
    ['Famille Malonga', 50_000, null, -5],
    [null, 10_000, null, -4],
    ['Joséphine T.', 15_000, 'Que Dieu bénisse votre foyer', -3],
    ['Les collègues du port', 75_000, 'De la part de toute l’équipe', -2],
    [null, 10_000, null, -1],
  ];
  state.pots = [
    {
      id: deps.newId(),
      ownerId: grace.id,
      code: 'GRACE7',
      title: 'Mariage de Grâce et Junior',
      description:
        'Le mariage aura lieu le mois prochain à Pointe-Noire. Merci pour votre soutien : chaque don nous aide pour la réception et l’installation du couple.',
      purpose: 'mariage',
      goal: 500_000,
      deadline: dayOf(12),
      payoutOperator: 'mtn',
      payoutMsisdn: grace.phone,
      status: 'open',
      collected: gifts.reduce((n, g) => n + g[1], 0),
      donors: gifts.length,
      feeTaken: 0,
      paidOut: 0,
      closedAt: null,
      createdAt: when(-7),
      donations: gifts.map(([name, amount, message, days]) => ({
        id: deps.newId(),
        checkoutId: deps.newId(),
        donorId: grace.id,
        amount,
        name,
        message,
        status: 'paid' as const,
        paidAt: when(days),
      })),
    },
  ];
  const order = [clarisse, prisca, brice, josephine];
  const payment = (
    round: number,
    payer: DUser,
    declared: number | null,
    confirmed: number | null,
    reference: string | null = null,
  ) => ({
    round,
    payerId: payer.id,
    reference,
    declaredAt: declared === null ? null : when(declared),
    confirmedAt: confirmed === null ? null : when(confirmed),
    remindedAt: null,
  });
  state.tontines = [
    {
      id: deps.newId(),
      ownerId: clarisse.id,
      code: 'MARCHE',
      name: 'Tontine des commerçantes du Grand Marché',
      amount: 10_000,
      frequency: 'weekly',
      maxMembers: 4,
      startDate: dayOf(-7),
      status: 'active',
      createdAt: when(-14),
      members: order.map((u, position) => ({
        userId: u.id,
        position,
        joinedAt: when(-14, position),
      })),
      payments: [
        payment(0, prisca, -8, -7, 'MP-4471'),
        payment(0, brice, -8, -7),
        payment(0, josephine, -7, -7),
        payment(1, clarisse, -1, null, 'MP-5520'),
        payment(1, brice, 0, null),
        payment(1, josephine, null, null),
        ...[2, 3].flatMap((round) =>
          order.filter((_, i) => i !== round).map((u) => payment(round, u, null, null)),
        ),
      ],
    },
  ];
  state.notifications.unshift({
    id: deps.newId(),
    userId: prisca.id,
    template: 'pot_invite',
    title: 'Invitation à une cagnotte',
    body: 'Grâce L. vous invite à soutenir « Mariage de Grâce et Junior ».',
    url: '/cagnotte/GRACE7',
    createdAt: when(-1),
  });

  // Cours : la professeure donne trois cours ; l'acheteuse a pris un forfait de 4 séances de
  // maths pour son fils (première séance hier, à marquer faite ; les suivantes à venir).
  const slot = (days: number, time: string) => {
    const d = new Date(`${dayOf(days)}T12:00:00Z`).getUTCDay();
    return { day: d === 0 ? 7 : d, time };
  };
  const mathsId = deps.newId();
  state.tutors = [
    {
      sellerId: shopIds.tutor!,
      bio: 'Professeure de mathématiques et de physique au lycée depuis 12 ans. Méthode, exercices types et annales du BEPC et du BAC.',
      areas: 'Lumumba, Tié-Tié, Centre-ville',
      courses: [
        {
          id: mathsId,
          subject: 'maths',
          level: 'college',
          mode: 'home',
          title: 'Maths 3e : préparation du BEPC',
          description: 'Reprise du cours, exercices types et sujets des années passées.',
          minutes: 90,
          price: 5000,
          slots: [slot(-1, '17:00'), slot(2, '17:00'), slot(4, '09:00')],
          active: true,
        },
        {
          id: deps.newId(),
          subject: 'physique',
          level: 'lycee',
          mode: 'tutor',
          title: 'Physique-chimie Terminale C et D',
          description: 'Petit groupe chez la professeure, à Lumumba.',
          minutes: 120,
          price: 7500,
          slots: [slot(5, '10:00'), slot(6, '15:00')],
          active: true,
        },
        {
          id: deps.newId(),
          subject: 'maths',
          level: 'primaire',
          mode: 'online',
          title: 'Soutien en calcul, CM1 et CM2',
          description: 'En visio, avec exercices envoyés avant chaque séance.',
          minutes: 60,
          price: 3000,
          slots: [slot(3, '16:00')],
          active: true,
        },
      ],
    },
  ];
  {
    const buyerToken = api.signIn(prisca);
    offset = -9 * 86_400_000 + (realNow.getTime() - real().getTime());
    const res = api.handle({
      method: 'POST',
      path: `/v1/lessons/courses/${mathsId}/bookings`,
      query: new URLSearchParams(),
      token: buyerToken,
      body: {
        date: dayOf(-1 - 7),
        time: '17:00',
        sessions: 4,
        student: 'Junior',
        landmark: 'Lumumba, rue Mbochi, maison bleue après la boulangerie',
        note: 'Il a du mal avec les fractions et la géométrie.',
      },
    });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    const booking = res.body as { checkoutId: string; orderIds: string[] };
    const pay = api.handle({
      method: 'POST',
      path: `/v1/checkouts/${booking.checkoutId}/payments`,
      query: new URLSearchParams(),
      token: buyerToken,
      body: { operator: 'mtn', phone: prisca.phone },
    });
    if (pay.status >= 400) throw new Error(JSON.stringify(pay.body));
    api.settlePayment((pay.body as S['Payment']).id);
    // Première séance (il y a 8 jours) faite, versée ; la deuxième (hier) reste à marquer faite.
    const first = state.orders.find((o) => o.id === booking.orderIds[0])!.lesson!;
    offset = Date.parse(first.startsAt) + 2 * 3_600_000 - real().getTime();
    const tutorToken = api.signIn(state.users.find((u) => u.phone === DEMO_ACCOUNTS.tutor.phone)!);
    const done = api.handle({
      method: 'POST',
      path: `/v1/seller/lessons/${booking.orderIds[0]}/done`,
      query: new URLSearchParams(),
      token: tutorToken,
      body: null,
    });
    if (done.status >= 400) throw new Error(JSON.stringify(done.body));
    offset = realNow.getTime() - real().getTime();
    api.tick();
  }

  // Santé : un cabinet de médecine générale. L'acheteuse a rendez-vous demain matin (à régler
  // sur place) ; l'agenda du jour a une consultation passée à marquer faite et une à venir.
  const general = deps.newId();
  const child = deps.newId();
  const morning = { from: '08:00', to: '12:00' };
  state.clinics = [
    {
      sellerId: shopIds.clinic!,
      practitioner: 'Dr Didier Okemba',
      specialty: 'generaliste',
      address: 'Boulevard Lumumba, immeuble Les Palmiers, 1er étage',
      landmark: 'Face à la pharmacie, entrée à gauche',
      about: 'Médecine générale, suivi des enfants, certificats. Consultation sur rendez-vous.',
      payment: 'both',
      hours: [
        ...[1, 2, 3, 4, 5].flatMap((day) => [
          { day, ...morning },
          { day, from: '15:00', to: '18:00' },
        ]),
        { day: 6, ...morning },
      ],
      services: [
        {
          id: general,
          title: 'Consultation de médecine générale',
          minutes: 30,
          price: 10_000,
          active: true,
        },
        {
          id: child,
          title: 'Consultation enfant (moins de 15 ans)',
          minutes: 30,
          price: 8000,
          active: true,
        },
        { id: deps.newId(), title: 'Certificat médical', minutes: 15, price: 5000, active: true },
      ],
    },
  ];
  {
    const at = (iso: string, minutes: number) => ({
      startsAt: iso,
      endsAt: new Date(Date.parse(iso) + minutes * 60_000).toISOString(),
    });
    const halfHour = (ms: number) => new Date(Math.floor(ms / 1_800_000) * 1_800_000).toISOString();
    const christelle = state.users.find((u) => u.phone === '+242055443322')!;
    const base = {
      sellerId: shopIds.clinic!,
      reason: null,
      pay: 'onsite' as const,
      orderId: null,
      status: 'booked' as const,
      remindedAt: null,
      doneAt: null,
      createdAt: when(-3),
    };
    state.appointments = [
      {
        ...base,
        id: deps.newId(),
        serviceId: child,
        patientId: prisca.id,
        patientName: 'Junior Nkounkou',
        reason: 'Fièvre depuis deux jours, toux.',
        ...at(new Date(`${dayOf(1)}T08:00:00Z`).toISOString(), 30),
      },
      {
        ...base,
        id: deps.newId(),
        serviceId: general,
        patientId: christelle.id,
        patientName: 'Christelle Ngoma',
        ...at(halfHour(realNow.getTime() - 3_600_000), 30),
      },
      {
        ...base,
        id: deps.newId(),
        serviceId: general,
        patientId: grace.id,
        patientName: 'Grâce Loemba',
        reason: 'Renouvellement d’ordonnance.',
        ...at(halfHour(realNow.getTime() + 2 * 3_600_000), 30),
      },
    ];
  }

  // Pharmacies de garde : les deux pharmacies se relaient chaque nuit (19 h → 8 h).
  state.pharmacyRotation = [shopIds.pharma!, shopIds.pharma2!];
  state.pharmacyDuties = [];

  // Les sessions ouvertes pour construire l'historique ne servent plus.
  state.sessions = {};
  state.messages = [];
  return state;
}
