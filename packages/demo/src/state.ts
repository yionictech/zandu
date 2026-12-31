import type { components } from '@zandu/api-client';

/**
 * État de la démonstration locale (docs/exploitation/demo-locale.md) : toutes les données de
 * l'application vivent dans cet objet, enregistré sur le téléphone. Aucune donnée réelle, aucun
 * serveur. Les formes suivent celles de l'API (contrat docs/api/openapi.yaml).
 */
type S = components['schemas'];

export type Role = S['User']['roles'][number];
export type OrderStatus = S['OrderStatus'];
export type DeliveryStatus = S['DeliveryStatus'];

export interface DUser {
  id: string;
  phone: string;
  fullName: string | null;
  roles: Role[];
  notificationsSeenAt: string | null;
  referralCode?: string;
  referredBy?: string | null;
}

export interface DShop {
  id: string;
  userId: string;
  shopName: string;
  slug: string;
  kind: 'individual' | 'business';
  city: string;
  pickupZoneId: string;
  payoutPhone: string;
  payoutOperator: S['Operator'];
  payoutAccountName: string | null;
  verificationStatus: S['VerificationStatus'];
  isOpen: boolean;
  defaultPrepMinutes: S['PrepMinutes'];
  openingHours: string | null;
  weeklyHours: S['WeeklyHours'] | null;
  soldCategoryIds: string[];
  termsAccepted: boolean;
  kycDocuments: Array<{ id: string; type: S['KycDocumentType']; createdAt: string }>;
  shopType?: S['ShopType'];
}

export interface DProduct {
  id: string;
  sellerId: string;
  categoryId: string;
  title: string;
  description: string;
  price: number;
  stock: number;
  /** Prix barré pendant une promotion (absent des démos enregistrées avant). */
  compareAtPrice?: number | null;
  condition: S['ProductCondition'];
  lowStockThreshold: number;
  status: S['ProductStatus'];
  city: string;
  photos: Array<{ id: string; url: string }>;
  createdAt: string;
  updatedAt: string;
  /** Options d'un plat (restaurants). */
  options?: S['DishOptions'] | null;
  /** Produits de la ferme : unité de vente du marché et date de récolte (« AAAA-MM-JJ »). */
  unit?: S['FarmUnit'] | null;
  harvestedAt?: string | null;
  /** Grossistes : unités par carton et minimum de cartons par commande. */
  packSize?: number | null;
  minQuantity?: number;
  /** Produit interne d'une pharmacie : porte les lignes des ordonnances, jamais affiché. */
  internal?: boolean;
}

export interface DReview {
  id: string;
  productId: string;
  orderItemId: string;
  sellerId: string;
  authorName: string;
  rating: number;
  comment: string | null;
  tags: S['ReviewTag'][];
  createdAt: string;
  reply: string | null;
  repliedAt: string | null;
}

export interface DItem {
  itemId: string;
  productId: string;
  title: string;
  categoryId: string;
  unitPrice: number;
  quantity: number;
  commission: number;
  reviewed: boolean;
  /** Choix du plat (restaurants) ; unitPrice comprend les suppléments. */
  options?: Array<{ group: string; choice: string; extra: number }> | null;
}

export interface DDelivery {
  status: DeliveryStatus;
  riderUserId: string;
  pickupCode: string;
  assignedAt: string;
  pickupConfirmedAt: string | null;
  pickedUpAt: string | null;
  arrivedAt: string | null;
  returnCode: string | null;
  returnConfirmedAt: string | null;
  returnedAt: string | null;
  deliveredAt: string | null;
  failureReason: string | null;
  handoverAttempts: number;
  contacts: Array<{ kind: 'call' | 'sms'; at: string }>;
  position: { lat: number; lng: number; accuracy: number | null; at: string } | null;
}

export interface DDispute {
  id: string;
  reason: S['DisputeReason'];
  description: string;
  status: 'open' | 'resolved';
  createdAt: string;
  sellerChoice: S['DisputeSellerChoice'] | null;
  sellerMessage: string | null;
  sellerRespondedAt: string | null;
  buyerEvidenceCount: number;
  sellerEvidenceCount: number;
}

export interface DOrder {
  id: string;
  publicRef: string;
  checkoutId: string;
  buyerId: string;
  sellerId: string;
  status: OrderStatus;
  items: DItem[];
  deliveryFee: number;
  courierShare: number;
  refundedAmount: number;
  deliveryMode: 'home' | 'pickup_point';
  zoneId: string;
  pickupPointId: string | null;
  shippingAddress: S['ShippingAddress'];
  handoverCode: string;
  sellerAcceptDeadline: string | null;
  readyPromisedAt: string | null;
  disputeWindowEndsAt: string | null;
  createdAt: string;
  paidAt: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  history: Array<{ status: OrderStatus; event: string; at: string }>;
  delivery: DDelivery | null;
  dispute: DDispute | null;
  /** Envoi de colis entre particuliers (absent : achat en boutique). */
  kind?:
    | 'shop'
    | 'parcel'
    | 'ride'
    | 'errand'
    | 'service'
    | 'booking'
    | 'ticket'
    | 'laundry'
    | 'event'
    | 'stay'
    | 'rental'
    | 'lesson'
    | 'appointment';
  /** Hôtel : séjour figé à la réservation (montant et commission dans ticketTotal). */
  stay?: NonNullable<S['OrderCore']['stay']>;
  rental?: NonNullable<S['OrderCore']['rental']>;
  /** Cours : une séance d'un forfait (montant et commission dans ticketTotal). */
  lesson?: NonNullable<S['OrderCore']['lesson']>;
  /** Rendez-vous médecin payé d'avance (montant et commission dans ticketTotal). */
  appointment?: NonNullable<S['OrderCore']['appointment']>;
  /** Billetterie : événement figé à l'achat (montant et commission dans ticketTotal). */
  event?: NonNullable<S['OrderCore']['event']>;
  /** Pressing : créneau de collecte, repères, étapes. */
  laundry?: NonNullable<S['OrderCore']['laundry']>;
  /** Billets de bus : trajet figé, montant et commission (pas de lignes produit). */
  ticket?: S['OrderCore']['ticket'];
  ticketTotal?: number;
  ticketCommission?: number;
  pickup?: {
    name: string;
    phone: string;
    landmark: string;
    zoneId: string;
    location?: S['GeoPoint'];
  } | null;
  parcel?: { size: S['ParcelSize']; description: string } | null;
  pointsUsed?: number;
  /** Moto-taxi : distance et temps estimés. */
  trip?: { distanceMeters: number; etaMinutes: number } | null;
  /** Recharge ou facture. */
  service?: S['ServiceView'] | null;
  /** Artisan à domicile. */
  booking?: {
    requestId: string;
    slotAt: string;
    description: string;
    landmark?: string;
  } | null;
  serviceTotal?: number;
  serviceMargin?: number;
  /** Mensualité d'assurance : contrat et mois payés. */
  insurance?: { policyId: string; months: number };
  /** Courses au marché. */
  errand?: {
    lines: string[];
    budget: number;
    market: string;
    note: string | null;
    spent: number | null;
    receipt: string | null;
    purchasedAt: string | null;
  } | null;
}

export interface DCheckout {
  id: string;
  buyerId: string;
  orderIds: string[];
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  pointsUsed?: number;
  /** Don à une cagnotte : panier sans commande, de ce montant. */
  potId?: string;
  amount?: number;
}

export interface DPayment {
  id: string;
  checkoutId: string;
  operator: S['Operator'];
  msisdn: string;
  amount: number;
  status: S['Payment']['status'];
  createdAt: string;
  expiresAt: string;
}

export interface DPayout {
  id: string;
  sellerId: string;
  orderId: string;
  amount: number;
  createdAt: string;
}

export interface DNotification {
  id: string;
  userId: string;
  template: string;
  title: string;
  body: string;
  url: string | null;
  createdAt: string;
}

/** Boîte des SMS de démonstration (codes de connexion et de remise), comme /dev/messages. */
export interface DMessage {
  recipient: string;
  channel: 'sms';
  template: string;
  variables: Record<string, string>;
  sentAt: string;
}

export interface DemoState {
  version: 1;
  /** Empreinte des données de départ (fingerprint.ts). */
  fingerprint?: string;
  users: DUser[];
  sessions: Record<string, string>;
  challenges: Array<{ id: string; phone: string; code: string; createdAt: string }>;
  messages: DMessage[];
  notifications: DNotification[];
  shops: DShop[];
  products: DProduct[];
  reviews: DReview[];
  checkouts: DCheckout[];
  payments: DPayment[];
  orders: DOrder[];
  payouts: DPayout[];
  uploads: Record<string, string>;
  /** Petites annonces (photos : URL ou « demo-photo:… »). */
  listings?: Array<{
    id: string;
    userId: string;
    kind: S['ListingKind'];
    title: string;
    description: string;
    price: number | null;
    pricePeriod: 'once' | 'month';
    zoneId: string;
    photos: string[];
    status: 'active' | 'closed' | 'hidden' | 'removed';
    closeReason: string | null;
    reporters: string[];
    expiresAt: string;
    createdAt: string;
  }>;
  listingMessages?: Array<{
    id: string;
    listingId: string;
    buyerId: string;
    senderId: string;
    body: string;
    createdAt: string;
  }>;
  /** Billets de bus : horaires réguliers des compagnies (départs créés à la demande). */
  busSchedules?: Array<{
    sellerId: string;
    /** Covoiturage (voiture d'un particulier) ou train ; car par défaut. */
    mode?: 'bus' | 'carpool' | 'train';
    /** Train : classe du départ. */
    travelClass?: 'first' | 'second';
    fromCity: string;
    toCity: string;
    /** Heure de Brazzaville, « HH:MM ». */
    time: string;
    durationMinutes: number;
    fare: number;
    seats: number;
    busLabel: string | null;
    departurePoint: string;
  }>;
  busTrips?: Array<{
    id: string;
    sellerId: string;
    mode?: 'bus' | 'carpool' | 'train';
    travelClass?: 'first' | 'second';
    fromCity: string;
    toCity: string;
    departsAt: string;
    durationMinutes: number;
    fare: number;
    seats: number;
    busLabel: string | null;
    departurePoint: string;
    status: 'scheduled' | 'departed' | 'cancelled';
    cancelReason: string | null;
  }>;
  busTickets?: Array<{
    id: string;
    orderId: string;
    tripId: string;
    seat: number;
    name: string;
    phone: string;
    code: string;
    boardedAt: string | null;
  }>;
  /** Billetterie d'événements : événements des organisateurs et billets vendus. */
  events?: Array<{
    id: string;
    sellerId: string;
    title: string;
    description: string;
    category: S['EventCategory'];
    city: 'Brazzaville' | 'Pointe-Noire';
    venue: string;
    startsAt: string;
    poster: string | null;
    status: 'scheduled' | 'held' | 'cancelled';
    cancelReason: string | null;
    tiers: Array<{ id: string; name: string; price: number; quota: number }>;
  }>;
  eventTickets?: Array<{
    id: string;
    orderId: string;
    eventId: string;
    tierId: string;
    holder: string;
    code: string;
    checkedInAt: string | null;
  }>;
  /** Hôtels et maisons d'hôtes : fiche et types de chambres (nuits réservées : commandes « stay »). */
  hotels?: Array<{
    sellerId: string;
    kind: 'hotel' | 'guesthouse';
    address: string;
    landmark: string;
    description: string;
    amenities: S['HotelAmenity'][];
    rooms: Array<{
      id: string;
      name: string;
      description: string;
      guests: number;
      price: number;
      quantity: number;
      photo: string | null;
      active: boolean;
    }>;
  }>;
  /** Cagnottes : dons payés par Mobile Money, versés à l'organisatrice à la clôture. */
  pots?: Array<{
    id: string;
    ownerId: string;
    code: string;
    title: string;
    description: string;
    purpose: S['PotPurpose'];
    goal: number | null;
    deadline: string;
    payoutOperator: S['Operator'];
    payoutMsisdn: string;
    status: 'open' | 'closed';
    collected: number;
    donors: number;
    feeTaken: number;
    paidOut: number;
    closedAt: string | null;
    createdAt: string;
    donations: Array<{
      id: string;
      checkoutId: string;
      donorId: string;
      amount: number;
      name: string | null;
      message: string | null;
      status: 'pending' | 'paid' | 'refunded';
      paidAt: string | null;
    }>;
  }>;
  /** Tontines : tour de rôle et suivi ; l'argent va de membre à membre, pas par Zandu. */
  tontines?: Array<{
    id: string;
    ownerId: string;
    code: string;
    name: string;
    amount: number;
    frequency: S['TontineFrequency'];
    maxMembers: number;
    startDate: string | null;
    status: S['TontineStatus'];
    createdAt: string;
    members: Array<{ userId: string; position: number | null; joinedAt: string }>;
    payments: Array<{
      round: number;
      payerId: string;
      reference: string | null;
      declaredAt: string | null;
      confirmedAt: string | null;
      remindedAt: string | null;
    }>;
  }>;
  /** Location de voitures : fiche du loueur et véhicules (jours loués : commandes « rental »). */
  /** Vente directe agricole : fiche de chaque producteur (ses produits sont ordinaires). */
  farms?: Array<{ sellerId: string } & S['FarmProfile']>;
  /** Ordonnances envoyées aux pharmacies (photos : adresses locales des envois). */
  prescriptions?: Array<{
    id: string;
    buyerId: string;
    sellerId: string;
    photos: string[];
    note: string | null;
    zoneId: string;
    recipientName: string;
    phone: string;
    landmark: string;
    status: 'requested' | 'quoted' | 'declined' | 'accepted' | 'cancelled';
    lines: S['PrescriptionLine'][] | null;
    deliveryFee: number;
    quoteNote: string | null;
    quotedAt: string | null;
    declineReason: string | null;
    orderId: string | null;
    createdAt: string;
  }>;
  /** Petites assurances : contrats (le premier paiement les active). */
  insurancePolicies?: Array<{
    id: string;
    userId: string;
    planId: string;
    insuredName: string;
    insuredPhone: string;
    detail: string | null;
    certificateNo: string | null;
    coveredFrom: string | null;
    paidUntil: string | null;
    cancelledAt: string | null;
    remindedFor: string | null;
    createdAt: string;
    claims: S['InsuranceClaim'][];
  }>;
  /** Démarches administratives : dossiers suivis par chaque utilisateur. */
  procedures?: Array<{
    id: string;
    userId: string;
    procedureId: string;
    piecesDone: string[];
    appointmentAt: string | null;
    place: string;
    notes: string;
    status: 'open' | 'done';
    remindedAt: string | null;
    createdAt: string;
  }>;
  /** Santé : fiche des cabinets, leurs actes, et les rendez-vous (payés ou sur place). */
  clinics?: Array<{
    sellerId: string;
    practitioner: string;
    specialty: S['Specialty'];
    address: string;
    landmark: string;
    about: string;
    payment: S['ClinicPayment'];
    hours: S['ClinicHours'][];
    services: S['ClinicService'][];
  }>;
  appointments?: Array<{
    id: string;
    sellerId: string;
    serviceId: string;
    patientId: string;
    patientName: string;
    reason: string | null;
    startsAt: string;
    endsAt: string;
    pay: 'online' | 'onsite';
    orderId: string | null;
    status: 'booked' | 'done' | 'no_show' | 'cancelled';
    remindedAt: string | null;
    doneAt: string | null;
    createdAt: string;
  }>;
  /** Cours et soutien scolaire : fiche du professeur et ses cours. */
  tutors?: Array<{
    sellerId: string;
    bio: string;
    areas: string;
    courses: Array<{
      id: string;
      subject: S['LessonSubject'];
      level: S['LessonLevel'];
      mode: S['LessonMode'];
      title: string;
      description: string;
      minutes: number;
      price: number;
      slots: S['LessonSlot'][];
      active: boolean;
    }>;
  }>;
  rentals?: Array<{
    sellerId: string;
    address: string;
    landmark: string;
    conditions: string;
    vehicles: Array<{
      id: string;
      name: string;
      category: S['VehicleCategory'];
      seats: number;
      automatic: boolean;
      airCon: boolean;
      description: string;
      price: number;
      driver: S['DriverOption'];
      driverPrice: number;
      deposit: number;
      photo: string | null;
      active: boolean;
    }>;
  }>;
  /** Gaz et eau : abonnements de recharge (rappel à l'échéance, le client paie chaque fois). */
  refillSubscriptions?: Array<{
    id: string;
    buyerId: string;
    productId: string;
    options: string[];
    quantity: number;
    everyDays: number;
    delivery: {
      zoneId: string;
      recipientName: string;
      phone: string;
      landmark: string;
      location?: { lat: number; lng: number; accuracy?: number };
    };
    nextAt: string;
    remindedAt: string | null;
    lastOrderAt: string | null;
    active: boolean;
  }>;
  /** Pharmacies de garde : tours déclarés, et relais de nuit de la démonstration. */
  pharmacyDuties?: Array<{
    id: string;
    sellerId: string;
    startsAt: string;
    endsAt: string;
    note: string | null;
  }>;
  pharmacyRotation?: string[];
  /** Demandes de devis aux artisans. */
  bookings?: Array<{
    id: string;
    buyerId: string;
    sellerId: string;
    productId: string;
    description: string;
    zoneId: string;
    landmark: string;
    wantedAt: string;
    status: S['BookingRequest']['status'];
    quoteAmount: number | null;
    quoteNote: string | null;
    slotAt: string | null;
    quotedAt: string | null;
    declineReason: string | null;
    orderId: string | null;
    createdAt: string;
  }>;
  /** Points fidélité (absents des démos enregistrées avant eux). */
  loyalty?: Array<{
    id: string;
    userId: string;
    points: number;
    kind: 'earned' | 'referral_bonus' | 'redeemed' | 'released' | 'restored';
    orderId: string | null;
    checkoutId: string | null;
    at: string;
  }>;
  /** Messagerie de la commande (absente des démos enregistrées avant elle). */
  chats?: Array<{
    id: string;
    orderId: string;
    authorId: string;
    role: 'buyer' | 'seller' | 'rider';
    body: string;
    /** Photo jointe (référence demo-photo: ou adresse data:). */
    photo?: string;
    createdAt: string;
  }>;
  chatReads?: Record<string, string>;
  coupons?: Array<{
    id: string;
    sellerId: string;
    code: string;
    percent: number;
    minSubtotal: number;
    maxUses: number | null;
    endsAt: string | null;
    active: boolean;
    createdAt: string;
    uses: number;
    discountGiven: number;
  }>;
  /** Vues des fiches produits (statistiques vendeur), par produit. */
  productViews?: Record<string, number>;
  /** Avis sur les livreurs (absents des démos enregistrées avant eux). */
  riderReviews?: Array<{
    orderId: string;
    riderUserId: string;
    rating: number;
    tags: string[];
    comment: string | null;
    createdAt: string;
  }>;
}
