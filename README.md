# Zandu

**La place de marché congolaise où l'on achète et vend en confiance, payé par Mobile Money.**

_Zandu_ signifie « marché » en kikongo (_zando_ en lingala). Les vendeurs publient leurs produits, les acheteurs paient avec
MTN MoMo ou Airtel Money, et **l'argent reste bloqué en séquestre jusqu'à la livraison** : le vendeur
est payé quand le client a son colis, l'acheteur est remboursé s'il ne l'a pas.
Lancement prévu à Pointe-Noire, puis Brazzaville et la zone CEMAC.

## État du projet

- **Base de données complète** (PostgreSQL 16) avec garde-fous en base : grand livre en partie double
  en écriture seule, équilibre vérifié à chaque transaction, transitions de commande verrouillées.
- **Règles métier pures** (`packages/domain`) : argent en FCFA entiers, commissions, machines à états
  commande et paiement, écritures comptables, plafonds des nouveaux vendeurs, filtre de messagerie.
- **API** (`apps/api`) : connexion par SMS, catalogue et recherche, panier multi-vendeurs, paiement Mobile
  Money (simulateur d'agrégateur), séquestre, livraison avec code de remise, litiges, remboursements,
  reversements automatiques, espace vendeur, photos et pièces KYC par URL signées, avis, back-office.
- **Application Android** (`apps/mobile`, Expo) : les trois métiers, utilisable sans réseau.
  - Acheteur : de l'accueil à l'avis.
  - Vendeur : ouvrir sa boutique, vérifier son identité, publier un produit « photo d'abord »,
    traiter les commandes, suivre son argent.
  - Livreur : ses missions et la remise contre le code de l'acheteur.
- **Site web acheteurs** (`apps/web`, Next.js) : un produit partagé sur WhatsApp s'affiche avec sa
  photo et son prix, et s'achète sans installer l'application (Mobile Money, suivi, réception).
  Quand le réseau coupe, les pages déjà vues, le panier et le suivi de commande restent lisibles.
- **Back-office du support** (`apps/backoffice`, Next.js) : vérification des boutiques, modération,
  assignation des livreurs, litiges, recherche de commandes, alertes, contrôle comptable ; pour les
  administrateurs, **rapports du mois** (ventes, commissions, boutiques, export CSV pour le comptable)
  et **taux de commission** modifiables ; connexion avec **second facteur obligatoire**.
- **Photos légères** : le worker décline chaque photo (vignette, fiche, partage WhatsApp) et en retire
  les métadonnées ; avec de vraies photos de téléphone, l'accueil passe de 5,2 Mo à 358 Ko en 3G.
- **Contrôle de caisse chaque nuit** : le relevé de l'agrégateur est comparé au grand livre,
  opération par opération ; les paiements dont le webhook s'est perdu sont conclus, les frais du
  relevé comptabilisés, et tout autre écart part en alerte, à clore par un administrateur avec une
  explication et, si besoin, une écriture.
- **Notifications sur le téléphone** : nouvelle commande, suivi de livraison, argent ; la toucher
  ouvre la commande. WhatsApp puis SMS prennent le relais si elle ne part pas, ou si un message
  important reste sans suite 15 minutes. Codes toujours par SMS.
- **Comptes du personnel** gérés par les administrateurs dans le back-office : ajout par numéro,
  rôle, retrait d'accès, déconnexion partout, second facteur ; chaque changement est journalisé et
  la personne est prévenue par SMS.
- **Prêt à mettre en ligne** (`Dockerfile`, `deploy/recette/`) : une image par service, une recette
  complète sur un seul serveur avec HTTPS automatique, paiements simulés et SMS de test protégés par
  mot de passe, APK Android de recette construit par GitHub Actions. Guide :
  [mettre la recette en ligne](docs/exploitation/mise-en-ligne-recette.md).
- **Démonstration sans serveur** : un APK « Zandu (démo) » qui tourne entièrement sur le téléphone
  avec des données fictives (acheteuse, vendeuse, livreur à un toucher), validé contre le contrat
  d'API. Guide : [démonstration locale](docs/exploitation/demo-locale.md) ; APK branché sur un
  serveur de test : [APK de test](docs/exploitation/apk-de-test.md).
- **Envoi de colis entre particuliers** : un livreur Zandu enlève le colis chez l'expéditeur et le
  remet au destinataire contre le code reçu par SMS ; prix selon les deux quartiers et la taille,
  payé en séquestre, remboursé si l'envoi est annulé avant l'enlèvement. Guide :
  [envoi de colis](docs/exploitation/envoi-de-colis.md).
- **Repas et restaurants** : rayon « Repas » (restaurants de la ville, ouverts d'abord), plats avec
  choix du client (taille, accompagnement, suppléments), acceptation en 15 minutes. Guide :
  [repas et restaurants](docs/exploitation/repas-et-restaurants.md).
- **Points fidélité et parrainage** : 1 point par 100 FCFA payés, utilisables à la commande
  (réduction payée par Zandu, le vendeur reçoit tout), 1 000 points au parrain et au filleul.
  Guide : [fidélité et parrainage](docs/exploitation/fidelite-et-parrainage.md).
- **Moto-taxi** : départ et arrivée sur la carte, prix à la distance avant de partir, payé en
  séquestre ; les livreurs acceptent eux-mêmes les courses (et les envois) disponibles. Guide :
  [moto-taxi](docs/exploitation/moto-taxi.md).
- **Courses au marché** : la liste du client, un budget maximum ; le livreur achète, saisit le
  ticket avec sa photo, le reste est remboursé aussitôt. Guide :
  [courses au marché](docs/exploitation/courses-au-marche.md).
- **Recharges et factures** : crédit et forfaits Airtel / MTN, électricité prépayée (code du
  compteur), eau, Canal+ ; exécuté juste après le paiement ou remboursé ; fournisseur simulé
  en attendant un contrat. Guide : [recharges et factures](docs/exploitation/recharges-et-factures.md).
- **Artisans à domicile** : devis (prix et créneau), paiement bloqué jusqu'à la fin du
  travail, code de fin de travail, 48 h de réclamation. Guide :
  [artisans à domicile](docs/exploitation/artisans-a-domicile.md).
- **Petites annonces** : emplois, logements, véhicules, occasion ; messagerie sans numéro,
  signalements et modération. Guide : [petites annonces](docs/exploitation/petites-annonces.md).
- **Billets de bus** : départs des compagnies, places, code par passager, embarquement au
  code, remboursement si annulé. Guide : [billets de bus](docs/exploitation/billets-de-bus.md).
- **Pharmacies de garde** : gardes déclarées par les pharmacies, liste « de garde maintenant »,
  produits sans ordonnance, 30 minutes pour accepter. Guide :
  [pharmacies de garde](docs/exploitation/pharmacies-de-garde.md).
- **Gaz et eau** : bouteilles en échange ou en consigne, bidons et packs d'eau, abonnements
  avec rappel et « commander maintenant ». Guide : [gaz et eau](docs/exploitation/gaz-et-eau.md).
- **Pressing à domicile** : prix à la pièce, créneau de collecte, linge collecté puis rapporté,
  code de retour, 48 h pour signaler une pièce abîmée. Guide : [pressing](docs/exploitation/pressing.md).
- **Billetterie d'événements** : agenda par ville, billets à QR code, contrôle à l'entrée (un seul
  passage), remboursement si l'événement est annulé. Guide : [billetterie](docs/exploitation/billetterie.md).
- **Hôtels et maisons d'hôtes** : chambres libres aux dates choisies, nuits payées d'avance,
  arrivée avec le code du client, hôte payé après l'arrivée. Guide : [hôtels](docs/exploitation/hotels.md).
- **Location de voitures** : avec ou sans chauffeur, à la journée, retrait contre le code du
  client, loueur payé après le retour. Guide : [location](docs/exploitation/location.md).
- **Tontine et cagnotte** : cagnottes (dons par Mobile Money, versés à la clôture, frais de 3 %)
  et tontines (tour de rôle, rappels, paiements confirmés par le bénéficiaire ; Zandu ne garde
  pas l'épargne). Guide : [tontine et cagnotte](docs/exploitation/cagnottes-et-tontines.md).
- **Cours et soutien scolaire** : professeurs par matière, niveau et lieu, séance ou forfait de
  4 ou 8 séances payé d'avance, professeur payé après chaque séance faite. Guide :
  [cours et soutien](docs/exploitation/cours-et-soutien.md).
- **Rendez-vous médecin** : cabinets par spécialité, créneaux libres, paiement d'avance (médecin
  payé après la consultation) ou sur place, rappel la veille, annulation jusqu'à 2 h avant. Guide :
  [santé](docs/exploitation/sante-rendez-vous.md).
- **Direct du producteur** : récoltes vendues par les producteurs à l'unité du marché (kg, régime,
  sac…), date de récolte et origine, paiement bloqué jusqu'à la remise. Guide :
  [producteurs](docs/exploitation/producteurs.md).
- **Covoiturage** : places libres des voitures de conducteurs vérifiés entre les villes, payées
  d'avance, code par passager au départ, conducteur payé 48 h après. Guide :
  [covoiturage](docs/exploitation/covoiturage.md).
- **Démarches** : guide des démarches administratives (où aller, pièces à réunir) et suivi de
  ses dossiers, avec rappel la veille du rendez-vous au guichet. Guide :
  [démarches](docs/exploitation/demarches.md).
- **Petites assurances** : santé, moto, boutique, obsèques, payées au mois par Mobile Money,
  attestation dès le premier paiement, rappel avant l'échéance, déclaration de sinistre avec
  photos ; **espace assureur** dans le back-office (décision, indemnité versée). Guide :
  [assurances](docs/exploitation/assurances.md).
- **Ordonnances** : photo de l'ordonnance envoyée à une pharmacie, devis du pharmacien ligne à
  ligne (générique proposé), paiement bloqué et livraison contre le code. Guide :
  [ordonnances](docs/exploitation/ordonnances.md).
- **Grossistes** : réassort des boutiques au carton (unités par carton, minimum de cartons),
  livraison groupée, un seul frais par grossiste. Guide :
  [grossistes](docs/exploitation/grossistes.md).
- **Train** : billets Pointe-Noire – Dolisie – Nkayi – Madingou – Brazzaville en 1re et 2e
  classe, voiture et place par SMS, code contrôlé à quai. Guide : [train](docs/exploitation/train.md).
- **410 tests automatiques** (dont tous les cas d'erreur de paiement du cahier des charges et un test de
  contrat OpenAPI), trente-cinq parcours de bout en bout pilotés dans un navigateur, et un essai complet de
  la recette en conteneurs à chaque pull request.

![Nouvelle direction visuelle](docs/ux/captures/fondations-sombres.jpg)

![Parcours acheteur](docs/ux/captures/parcours-acheteur.jpg)

![Parcours vendeur et livreur](docs/ux/captures/parcours-vendeur-livreur.jpg)

![Site web](docs/ux/captures/site-web.jpg)

![Back-office du support](docs/ux/captures/back-office.jpg)

![Rapports et commissions](docs/ux/captures/rapports.jpg)

![Rapprochement](docs/ux/captures/rapprochement.jpg)

![Personnel](docs/ux/captures/personnel.jpg)

![Site sans réseau](docs/ux/captures/hors-ligne.jpg)

![Application sans réseau](docs/ux/captures/application-hors-ligne.jpg)

![Recette en ligne](docs/ux/captures/recette.jpg)

![Photos légères](docs/ux/captures/photos-legeres.jpg)

À construire : branchement de l'agrégateur réel (relevé compris) et du fournisseur SMS/WhatsApp.
Voir la
[feuille de route](docs/produit/feuille-de-route-16-semaines.md).

## Documentation

Tout est dans [`docs/`](docs/README.md) : architecture, décisions (ADR), expérience utilisateur,
feuille de route, décisions à prendre, contrat d'API.

## Démarrage rapide

```bash
pnpm install
docker compose up -d
cp .env.example .env && export $(grep -v '^#' .env | xargs)
pnpm db:migrate && pnpm db:seed
pnpm test            # 410 tests
pnpm dev:api         # http://localhost:3000/health
```

Détails : [guide du développeur](docs/developpement.md).

## Structure

```
apps/api/          API HTTP + worker (Node.js, Fastify)
apps/mobile/       Application Android : acheteur, vendeur, livreur (React Native, Expo)
apps/web/          Site web acheteurs (Next.js, rendu serveur, aperçus WhatsApp)
apps/backoffice/   Back-office du support (Next.js, rendu serveur)
packages/domain/   Règles métier pures (argent, statuts, grand livre)
packages/api-client/  Client typé généré depuis le contrat OpenAPI
packages/design/   Fondations visuelles partagées (couleurs, polices, espacements)
db/migrations/     Schéma SQL versionné
db/seeds/          Données de référence (zones, tarifs, catégories, commissions)
deploy/recette/    Recette sur un serveur : Docker Compose, Caddy, vérifications, sauvegardes
Dockerfile         Images de l'API, du site web et du back-office
docs/              Dossier d'architecture
```
