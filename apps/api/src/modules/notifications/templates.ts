/**
 * Modèles de messages en français. Les traductions lingala / kituba s'ajoutent ici sans
 * toucher au code métier (exigence « textes séparés du code »).
 */
type Vars = Record<string, string>;

export const TEMPLATES: Record<string, (v: Vars) => string> = {
  otp_code: (v) =>
    `Zandu : votre code est ${v.code}. Il expire dans 5 minutes. Ne le communiquez à personne, même au support.`,
  buyer_payment_confirmed: (v) =>
    `Zandu : paiement de ${v.amount} reçu pour la commande ${v.ref}. Votre argent est bloqué en sécurité jusqu'à la livraison.`,
  buyer_handover_code: (v) =>
    `Zandu : code de remise de la commande ${v.ref} : ${v.code}. Donnez-le au livreur uniquement quand vous avez le colis en main.`,
  seller_new_order: (v) =>
    `Zandu : nouvelle commande ${v.ref} payée (${v.amount}). Acceptez-la dans l'application avant ${v.deadline}.`,
  buyer_order_accepted: (v) => `Zandu : le vendeur prépare votre commande ${v.ref}.`,
  buyer_in_delivery: (v) =>
    `Zandu : votre commande ${v.ref} est en route. Préparez votre code de remise.`,
  buyer_rider_arrived: (v) =>
    `Zandu : votre livreur est arrivé avec la commande ${v.ref}. Préparez votre code de remise.`,
  buyer_delivery_returning: (v) =>
    `Zandu : le livreur n'a pas pu vous remettre la commande ${v.ref}. Zandu vous contacte pour une nouvelle livraison ; votre argent reste bloqué en sécurité.`,
  buyer_awaiting_collection: (v) => `Zandu : votre commande ${v.ref} vous attend au point relais.`,
  buyer_delivered: (v) =>
    `Zandu : commande ${v.ref} remise. Un problème ? Signalez-le dans l'application avant ${v.deadline}.`,
  seller_order_completed: (v) =>
    `Zandu : commande ${v.ref} terminée. ${v.amount} ont été crédités sur votre solde.`,
  order_cancelled: (v) =>
    `Zandu : la commande ${v.ref} est annulée.${v.refund ? ` Remboursement de ${v.refund} en cours.` : ''}`,
  seller_dispute_opened: (v) =>
    `Zandu : un litige est ouvert sur la commande ${v.ref}. Le reversement est suspendu.`,
  seller_dispute_reminder: (v) =>
    `Zandu : le support attend votre réponse au litige sur la commande ${v.ref}, avant ${v.deadline}. Répondez dans l'application.`,
  buyer_refunded: (v) =>
    `Zandu : remboursement de ${v.amount} envoyé sur votre compte Mobile Money.`,
  withdrawal_code: (v) =>
    `Zandu : code de confirmation de votre retrait de ${v.amount} : ${v.code}. Ne le donnez à personne, même au support.`,
  account_deletion_code: (v) =>
    `Zandu : code ${v.code} pour supprimer définitivement votre compte. Si vous n'avez rien demandé, ignorez ce message.`,
  seller_withdrawal_rejected: (v) =>
    `Zandu : votre retrait de ${v.amount} n'a pas été validé (${v.reason}). L'argent est de nouveau disponible dans l'application.`,
  seller_payout_sent: (v) =>
    `Zandu : reversement de ${v.amount} envoyé sur votre compte Mobile Money.`,
  buyer_late_payment: (v) =>
    `Zandu : votre paiement de ${v.amount} est arrivé après l'expiration de la commande. Il vous est remboursé automatiquement.`,
  incoming_call: (v) =>
    `Zandu : ${v.caller} vous appelle (commande ${v.ref}). Touchez pour répondre.`,
  laundry_paid: (v) =>
    `Zandu : pressing ${v.ref} payé (${v.amount}). Le coursier du pressing passe au créneau choisi ; votre argent reste bloqué jusqu'au retour du linge.`,
  laundry_new: (v) =>
    `Zandu : nouvelle commande de pressing ${v.ref} (${v.amount}). Créneau de collecte dans l'application.`,
  laundry_code: (v) =>
    `Zandu : code de retour du linge ${v.ref} : ${v.code}. Donnez-le au coursier seulement quand vous avez vérifié votre linge.`,
  laundry_collected: (v) => `Zandu : votre linge (${v.ref}) est au pressing.`,
  laundry_ready: (v) =>
    `Zandu : votre linge (${v.ref}) est prêt, il revient chez vous. Préparez votre code de retour.`,
  laundry_returned: (v) =>
    `Zandu : linge ${v.ref} rendu. Un problème (pièce abîmée ou manquante) ? Signalez-le dans l'application avant ${v.deadline}.`,
  refill_due: (v) =>
    `Zandu : c'est le moment de recommander « ${v.title} ». Ouvrez l'application pour commander en un geste ; vous payez par Mobile Money.`,
  listing_message: (v) => `Zandu : ${v.author} (annonce « ${v.title} ») : ${v.preview}`,
  order_message: (v) => `Zandu : ${v.author} (commande ${v.ref}) : ${v.preview}`,
  support_alert: (v) => `[Zandu support] ${v.message}`,
  loyalty_earned: (v) =>
    `Zandu : +${v.points} points fidélité pour votre commande. 1 point = 1 FCFA de réduction.`,
  loyalty_referral_bonus: (v) =>
    `Zandu : +${v.points} points de parrainage ! Merci de faire connaître Zandu.`,
  prescription_submitted: () =>
    'Zandu : nouvelle ordonnance reçue. Ouvrez « Ordonnances » dans votre espace pharmacie pour envoyer le devis.',
  prescription_quoted: (v) =>
    `Zandu : ${v.shop} a répondu à votre ordonnance. Total ${v.amount} livraison comprise, devis valable 24 h.`,
  prescription_declined: (v) =>
    `Zandu : ${v.shop} ne peut pas servir votre ordonnance. Motif : ${v.reason}`,
  booking_requested: (v) =>
    `Zandu : nouvelle demande de devis pour « ${v.title} ». Répondez dans l'application.`,
  booking_quoted: (v) =>
    `Zandu : devis reçu pour « ${v.title} » : ${v.amount}, le ${v.slot}. Acceptez et payez dans l'application.`,
  booking_declined: (v) =>
    `Zandu : l'artisan ne peut pas prendre « ${v.title} ». Essayez un autre artisan dans l'application.`,
  booking_paid: (v) =>
    `Zandu : rendez-vous ${v.ref} payé (${v.amount}). L'argent reste bloqué jusqu'à la fin du travail.`,
  booking_confirmed: (v) =>
    `Zandu : rendez-vous ${v.ref} confirmé et payé (${v.amount}). Le travail fini, saisissez le code du client.`,
  booking_code: (v) =>
    `Zandu : code de fin de travail ${v.ref} : ${v.code}. Donnez-le à l'artisan seulement quand le travail est fini.`,
  booking_done: (v) =>
    `Zandu : travail ${v.ref} terminé. Un problème ? Signalez-le dans l'application avant ${v.deadline}.`,
  ticket_paid: (v) =>
    `Zandu : ${v.count} billet(s) de bus ${v.ref} payé(s) (${v.amount}). Chaque passager reçoit son code par SMS.`,
  ticket_sold: (v) => `Zandu : billets ${v.ref} vendus (${v.amount}). Voir la liste des passagers.`,
  ticket_code: (v) =>
    `Zandu : ${v.name}, billet ${v.trip}, place ${v.seat}. Code à montrer au contrôleur : ${v.code}`,
  event_paid: (v) =>
    `Zandu : ${v.count} billet(s) pour ${v.event} payé(s) (${v.amount}). Vos QR codes sont dans l'application (Mes commandes) ; codes de secours : ${v.codes}`,
  stay_paid: (v) =>
    `Zandu : réservation ${v.ref} chez ${v.hotel} ${v.dates} payée (${v.amount}). Votre code d'arrivée arrive par SMS.`,
  stay_new: (v) =>
    `Zandu : nouvelle réservation ${v.ref} ${v.dates} (${v.nights} nuit(s), ${v.amount}). À l'arrivée, demandez le code du client.`,
  stay_code: (v) =>
    `Zandu : code d'arrivée ${v.ref} chez ${v.hotel} : ${v.code}. Donnez-le à la réception à votre arrivée, contre la clé de la chambre.`,
  stay_arrived: (v) =>
    `Zandu : arrivée confirmée (${v.ref}). Un problème avec la chambre ? Signalez-le dans l'application avant ${v.deadline}.`,
  stay_cancelled: (v) =>
    `Zandu : réservation ${v.ref} annulée.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  rental_paid: (v) =>
    `Zandu : location ${v.ref} (${v.vehicle} chez ${v.agency}) ${v.dates} payée (${v.amount}). Votre code de retrait arrive par SMS.${v.deposit}`,
  rental_new: (v) =>
    `Zandu : nouvelle location ${v.ref} : ${v.vehicle}${v.driver} ${v.dates} (${v.amount}). Au retrait, demandez le code du client.`,
  rental_code: (v) =>
    `Zandu : code de retrait ${v.ref} chez ${v.agency} (${v.address}) : ${v.code}. Donnez-le au loueur contre les clés.`,
  rental_picked: (v) =>
    `Zandu : clés remises (${v.ref}). Bonne route ! Retour du ${v.vehicle} prévu le ${v.end}.`,
  rental_returned: (v) =>
    `Zandu : retour du véhicule confirmé (${v.ref}). Un problème ? Signalez-le dans l'application avant ${v.deadline}.`,
  rental_cancelled: (v) =>
    `Zandu : location ${v.ref} annulée.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  appointment_booked: (v) =>
    `Zandu : rendez-vous avec ${v.practitioner} (${v.clinic}) le ${v.when}, ${v.address}. Consultation ${v.pay}. Annulation possible jusqu'à 2 h avant.`,
  appointment_new: (v) => `Zandu : nouveau rendez-vous, ${v.patient} — ${v.service}, le ${v.when}.`,
  insurance_claim_submitted: (v) =>
    `Zandu assurances : nouveau sinistre ${v.plan} déclaré (${v.amount}). À instruire dans votre espace assureur.`,
  insurance_claim_accepted: (v) =>
    `Zandu : votre sinistre ${v.plan} est accepté par l'assureur. Indemnité retenue : ${v.amount}, versée par Mobile Money.`,
  insurance_claim_rejected: (v) =>
    `Zandu : votre sinistre ${v.plan} n'est pas pris en charge par l'assureur. Motif : ${v.note}`,
  insurance_claim_paid: (v) =>
    `Zandu : l'assureur vous a versé ${v.amount} pour votre sinistre ${v.plan} (réf. ${v.reference}).`,
  insurance_due: (v) =>
    `Zandu : votre assurance ${v.plan} arrive à échéance le ${v.date}. Payez ${v.amount} dans l'appli pour rester couvert (${v.grace} jours de grâce).`,
  procedure_reminder: (v) =>
    `Zandu : rappel, rendez-vous demain pour « ${v.title} » le ${v.when}${v.place ? `, ${v.place}` : ''}. Pièces réunies : ${v.ready}.`,
  appointment_reminder: (v) =>
    `Zandu : rappel, rendez-vous demain avec ${v.practitioner} le ${v.when}, ${v.address}. Empêché ? Annulez dans l'appli jusqu'à 2 h avant.`,
  appointment_cancelled: (v) =>
    `Zandu : rendez-vous avec ${v.practitioner} du ${v.when} annulé.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  appointment_cancelled_clinic: (v) => `Zandu : rendez-vous de ${v.patient} du ${v.when} annulé.`,
  appointment_done: (v) =>
    `Zandu : consultation chez ${v.clinic} marquée faite. Un problème ? Signalez-le avant ${v.deadline}.`,
  lesson_paid: (v) =>
    `Zandu : cours « ${v.title} » avec ${v.tutor} réservé pour ${v.student} (${v.count} séance(s), première le ${v.when}). Le professeur n'est payé qu'après chaque séance.`,
  lesson_new: (v) =>
    `Zandu : nouvel élève, ${v.student} — « ${v.title} », ${v.count} séance(s) dès le ${v.when}. Lieu : ${v.place}.`,
  lesson_done: (v) =>
    `Zandu : séance « ${v.title} »${v.session} marquée faite par le professeur. Un problème ? Signalez-le avant ${v.deadline}.`,
  lesson_cancelled: (v) =>
    `Zandu : séance « ${v.title} » du ${v.when} annulée.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  lesson_cancelled_tutor: (v) =>
    `Zandu : séance « ${v.title} » du ${v.when} avec ${v.student} annulée.`,
  pot_donation: (v) =>
    `Zandu : nouveau don de ${v.amount} pour « ${v.title} ». Total collecté : ${v.total}.`,
  pot_closed: (v) =>
    `Zandu : cagnotte « ${v.title} » close. ${v.net} partent sur votre Mobile Money (frais de service ${v.fee}).`,
  pot_paid_out: (v) => `Zandu : ${v.amount} de votre cagnotte envoyés sur votre Mobile Money.`,
  tontine_joined: (v) => `Zandu : ${v.member} a rejoint la tontine « ${v.name} ».`,
  tontine_started: (v) =>
    `Zandu : la tontine « ${v.name} » commence. Votre tour : n° ${v.position}, le ${v.date}. Le calendrier est dans l'application.`,
  tontine_declared: (v) =>
    `Zandu : ${v.payer} dit vous avoir payé ${v.amount} (tontine « ${v.name} »). Confirmez la réception dans l'application.`,
  tontine_reminder: (v) =>
    `Zandu : tontine « ${v.name} » — pensez à payer ${v.amount} à ${v.beneficiary} avant le ${v.due}, puis déclarez-le dans l'application.`,
  event_sold: (v) => `Zandu : ${v.count} billet(s) vendu(s) pour ${v.event} (${v.amount}).`,
  event_cancelled: (v) =>
    `Zandu : billets ${v.ref} annulés.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  ticket_cancelled: (v) =>
    `Zandu : billets ${v.ref} annulés.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  service_done: (v) =>
    `Zandu : ${v.label} réglé (${v.ref}).${v.token ? ` Code à taper sur le compteur : ${v.token}` : ''}`,
  service_failed: (v) =>
    `Zandu : la recharge ou la facture ${v.ref} n'a pas pu être faite.${v.refund ? ` ${v.refund} vous sont remboursés.` : ''}`,
  errand_paid: (v) =>
    `Zandu : courses ${v.ref} payées (${v.amount}, budget compris). Un livreur va aller au marché ; ce qui n'est pas dépensé vous est remboursé.`,
  errand_rider_assigned: (v) => `Zandu : ${v.rider} part faire vos courses ${v.ref}.`,
  errand_purchased: (v) =>
    `Zandu : courses ${v.ref} achetées (${v.spent}).${v.unused ? ` ${v.unused} vous sont remboursés.` : ''} Le livreur arrive ; ticket visible dans l'application.`,
  ride_paid: (v) =>
    `Zandu : course ${v.ref} payée (${v.amount}). Un conducteur Zandu va accepter votre course.`,
  ride_code: (v) =>
    `Zandu : code de fin de course ${v.ref} : ${v.code}. Donnez-le au conducteur seulement à l'arrivée.`,
  ride_driver_coming: (v) =>
    `Zandu : ${v.rider} arrive pour votre course ${v.ref}. Saisissez son code dans l'application en montant.`,
  ride_done: (v) => `Zandu : course ${v.ref} terminée. Merci d'avoir voyagé avec Zandu !`,
  parcel_rider_assigned: (v) =>
    `Zandu : ${v.rider} vient chercher votre colis ${v.ref}. Demandez-lui son code de retrait.`,
  parcel_paid: (v) =>
    `Zandu : envoi ${v.ref} payé (${v.amount}). Un livreur va venir chercher le colis ; votre argent reste bloqué jusqu'à la remise.`,
  parcel_recipient_code: (v) =>
    `Zandu : ${v.sender} vous envoie un colis (${v.ref}). Code de remise : ${v.code}. Donnez-le au livreur uniquement quand vous avez le colis en main.`,
  parcel_picked_up: (v) => `Zandu : le livreur a votre colis ${v.ref}, il est en route.`,
  parcel_recipient_on_way: (v) =>
    `Zandu : le colis de ${v.sender} (${v.ref}) est en route vers vous. Gardez votre code de remise.`,
  parcel_recipient_arrived: (v) =>
    `Zandu : le livreur est arrivé avec votre colis ${v.ref}. Préparez votre code de remise.`,
  parcel_delivered: (v) =>
    `Zandu : colis ${v.ref} remis au destinataire. Un problème ? Signalez-le dans l'application avant ${v.deadline}.`,
  parcel_returning: (v) =>
    `Zandu : le destinataire n'a pas pu recevoir le colis ${v.ref}. Le livreur vous le rapporte.`,
  staff_access: (v) =>
    `Zandu back-office : ${v.message} Si vous n'êtes pas au courant, prévenez immédiatement un administrateur.`,
};

/**
 * Messages qui passent d'abord par une notification sur le téléphone (quand l'application est
 * installée et connectée), avec leur titre. `fallback` : doublée par WhatsApp puis SMS si elle
 * n'est ni ouverte ni suivie d'une visite dans l'application sous PUSH_FALLBACK_MINUTES — pour
 * ce qui demande d'agir (accepter une commande, être là pour la livraison) ou touche à l'argent.
 * Les autres restent de simples nouvelles. Codes (connexion, remise) et accès du personnel : SMS.
 */
export const PUSH: Record<string, { title: string; fallback: boolean }> = {
  order_message: { title: 'Nouveau message', fallback: false },
  listing_message: { title: 'Message sur votre annonce', fallback: false },
  refill_due: { title: 'Gaz et eau : pensez à recommander', fallback: true },
  laundry_new: { title: 'Nouvelle commande de pressing', fallback: true },
  laundry_collected: { title: 'Linge au pressing', fallback: false },
  laundry_ready: { title: 'Votre linge revient', fallback: false },
  incoming_call: { title: 'Appel entrant', fallback: false },
  seller_new_order: { title: 'Nouvelle commande', fallback: true },
  seller_dispute_opened: { title: 'Litige ouvert', fallback: true },
  seller_dispute_reminder: { title: 'Litige : votre réponse est attendue', fallback: true },
  seller_order_completed: { title: 'Argent crédité', fallback: false },
  seller_payout_sent: { title: 'Reversement envoyé', fallback: true },
  seller_withdrawal_rejected: { title: 'Retrait non validé', fallback: true },
  buyer_payment_confirmed: { title: 'Paiement reçu', fallback: false },
  buyer_order_accepted: { title: 'Commande en préparation', fallback: false },
  buyer_in_delivery: { title: 'Commande en route', fallback: true },
  buyer_delivery_returning: { title: 'Livraison manquée', fallback: true },
  buyer_awaiting_collection: { title: 'Colis au point relais', fallback: true },
  buyer_delivered: { title: 'Commande remise', fallback: false },
  order_cancelled: { title: 'Commande annulée', fallback: true },
  buyer_refunded: { title: 'Remboursement envoyé', fallback: true },
  buyer_late_payment: { title: 'Paiement remboursé', fallback: true },
  parcel_paid: { title: 'Envoi payé', fallback: false },
  ride_paid: { title: 'Course payée', fallback: false },
  errand_paid: { title: 'Courses payées', fallback: false },
  service_done: { title: 'Recharge faite', fallback: false },
  prescription_submitted: { title: 'Nouvelle ordonnance', fallback: false },
  prescription_quoted: { title: 'Devis de la pharmacie', fallback: false },
  prescription_declined: { title: 'Ordonnance non servie', fallback: false },
  booking_requested: { title: 'Demande de devis', fallback: true },
  booking_quoted: { title: 'Devis reçu', fallback: true },
  booking_declined: { title: 'Demande refusée', fallback: false },
  booking_paid: { title: 'Rendez-vous payé', fallback: false },
  booking_confirmed: { title: 'Rendez-vous confirmé', fallback: true },
  booking_done: { title: 'Travail terminé', fallback: false },
  service_failed: { title: 'Recharge remboursée', fallback: true },
  ticket_paid: { title: 'Billets payés', fallback: false },
  ticket_sold: { title: 'Billets vendus', fallback: false },
  ticket_cancelled: { title: 'Billets annulés', fallback: false },
  event_paid: { title: 'Billets payés', fallback: true },
  event_sold: { title: 'Billets vendus', fallback: false },
  stay_paid: { title: 'Réservation payée', fallback: false },
  stay_new: { title: 'Nouvelle réservation', fallback: true },
  stay_code: { title: 'Code d’arrivée', fallback: false },
  stay_arrived: { title: 'Arrivée confirmée', fallback: false },
  stay_cancelled: { title: 'Réservation annulée', fallback: false },
  event_cancelled: { title: 'Billets annulés', fallback: false },
  rental_paid: { title: 'Location payée', fallback: false },
  rental_new: { title: 'Nouvelle location', fallback: true },
  rental_code: { title: 'Code de retrait', fallback: false },
  rental_picked: { title: 'Clés remises', fallback: false },
  rental_returned: { title: 'Véhicule rendu', fallback: false },
  rental_cancelled: { title: 'Location annulée', fallback: false },
  appointment_booked: { title: 'Rendez-vous confirmé', fallback: false },
  appointment_new: { title: 'Nouveau rendez-vous', fallback: false },
  appointment_reminder: { title: 'Rendez-vous demain', fallback: false },
  procedure_reminder: { title: 'Démarche demain', fallback: false },
  insurance_due: { title: 'Échéance d’assurance', fallback: false },
  insurance_claim_submitted: { title: 'Nouveau sinistre', fallback: false },
  insurance_claim_accepted: { title: 'Sinistre accepté', fallback: false },
  insurance_claim_rejected: { title: 'Sinistre refusé', fallback: false },
  insurance_claim_paid: { title: 'Indemnité versée', fallback: false },
  appointment_cancelled: { title: 'Rendez-vous annulé', fallback: false },
  appointment_cancelled_clinic: { title: 'Rendez-vous annulé', fallback: false },
  appointment_done: { title: 'Consultation faite', fallback: false },
  lesson_paid: { title: 'Cours réservé', fallback: false },
  lesson_new: { title: 'Nouvel élève', fallback: true },
  lesson_done: { title: 'Séance faite', fallback: false },
  lesson_cancelled: { title: 'Séance annulée', fallback: false },
  lesson_cancelled_tutor: { title: 'Séance annulée', fallback: false },
  pot_donation: { title: 'Nouveau don', fallback: false },
  pot_closed: { title: 'Cagnotte close', fallback: true },
  pot_paid_out: { title: 'Cagnotte versée', fallback: true },
  tontine_joined: { title: 'Nouveau membre', fallback: false },
  tontine_started: { title: 'Tontine lancée', fallback: true },
  tontine_declared: { title: 'Part à confirmer', fallback: false },
  tontine_reminder: { title: 'Tontine : échéance demain', fallback: true },
  errand_rider_assigned: { title: 'Le livreur part au marché', fallback: false },
  errand_purchased: { title: 'Courses achetées', fallback: true },
  ride_driver_coming: { title: 'Votre conducteur arrive', fallback: true },
  ride_done: { title: 'Course terminée', fallback: false },
  parcel_rider_assigned: { title: 'Le livreur arrive', fallback: true },
  loyalty_earned: { title: 'Points gagnés', fallback: false },
  loyalty_referral_bonus: { title: 'Bonus de parrainage', fallback: false },
  parcel_picked_up: { title: 'Colis enlevé', fallback: false },
  parcel_delivered: { title: 'Colis remis', fallback: false },
  parcel_returning: { title: 'Colis non remis', fallback: true },
};

/**
 * Centre de notifications de l'application : titres des messages montrés, et textes remplacés
 * quand le message d'origine ne doit pas être relu dans l'application. Les codes de connexion et
 * les messages du personnel n'y figurent pas.
 */
export const INBOX_HIDDEN = [
  'otp_code',
  'withdrawal_code',
  'account_deletion_code',
  'staff_access',
  'support_alert',
  'order_message',
  'listing_message',
  'incoming_call',
];
export const INBOX: Record<string, { title: string; body?: string }> = {
  ...Object.fromEntries(Object.entries(PUSH).map(([k, v]) => [k, { title: v.title }])),
  buyer_rider_arrived: { title: 'Votre livreur est arrivé' },
  buyer_handover_code: {
    title: 'Code de remise',
    body: "Votre code est arrivé par SMS. Ne le donnez au livreur qu'une fois le colis en main.",
  },
};

/** Texte d'une notification : sans le préfixe « Zandu : », le titre le remplace. */
export const pushBody = (text: string): string => text.replace(/^Zandu : /, '');

export function render(template: string, variables: Vars): string {
  const fn = TEMPLATES[template];
  if (!fn) throw new Error(`Modèle de message inconnu : ${template}`);
  return fn(variables);
}
