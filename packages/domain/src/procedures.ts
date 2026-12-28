import { DomainError } from './errors.js';

/**
 * Démarches administratives : un guide des démarches courantes (où aller, pièces à réunir,
 * conseils) et le suivi personnel de chaque dossier (pièces cochées, rendez-vous, rappel la
 * veille). Les listes sont indicatives : chacune rappelle de les confirmer auprès du service.
 */
export const PROCEDURE_CATEGORIES = ['etat-civil', 'identite', 'justice', 'transport'] as const;
export type ProcedureCategory = (typeof PROCEDURE_CATEGORIES)[number];

export interface ProcedureGuide {
  id: string;
  title: string;
  category: ProcedureCategory;
  office: string;
  pieces: readonly string[];
  tips: string;
}

const P = (
  id: string,
  title: string,
  category: ProcedureCategory,
  office: string,
  pieces: string[],
  tips: string,
): ProcedureGuide => ({ id, title, category, office, pieces, tips });

export const PROCEDURES: readonly ProcedureGuide[] = [
  P(
    'acte-naissance',
    'Copie intégrale d’acte de naissance',
    'etat-civil',
    'Mairie ou centre d’état civil du lieu de naissance',
    [
      'Pièce d’identité du demandeur',
      'Date et lieu de naissance',
      'Noms des deux parents',
      'Numéro de l’acte, s’il est connu',
    ],
    'Demandez plusieurs copies d’un coup : elles servent pour presque toutes les autres démarches.',
  ),
  P(
    'certificat-residence',
    'Certificat de résidence',
    'etat-civil',
    'Mairie d’arrondissement',
    [
      'Pièce d’identité',
      'Attestation du chef de quartier',
      'Justificatif de domicile (facture, contrat de bail)',
    ],
    'Passez d’abord chez le chef de quartier : son attestation est souvent demandée.',
  ),
  P(
    'legalisation',
    'Légalisation d’un document',
    'etat-civil',
    'Mairie d’arrondissement',
    ['Document original', 'Photocopies à légaliser', 'Pièce d’identité'],
    'Faites les photocopies avant de venir et gardez toujours l’original avec vous.',
  ),
  P(
    'certificat-nationalite',
    'Certificat de nationalité',
    'justice',
    'Tribunal de grande instance',
    [
      'Copie intégrale d’acte de naissance',
      'Acte de naissance ou pièce d’identité d’un parent congolais',
      'Photos d’identité',
    ],
    'Il est demandé pour la carte d’identité et le passeport : commencez par lui.',
  ),
  P(
    'casier-judiciaire',
    'Extrait de casier judiciaire',
    'justice',
    'Tribunal de grande instance du lieu de naissance',
    ['Copie intégrale d’acte de naissance', 'Pièce d’identité'],
    'Souvent demandé pour un emploi ou un concours : vérifiez la durée de validité exigée.',
  ),
  P(
    'cni',
    'Carte nationale d’identité',
    'identite',
    'Service de l’identification (commissariat)',
    [
      'Copie intégrale d’acte de naissance',
      'Certificat de nationalité',
      'Photos d’identité',
      'Certificat de résidence',
    ],
    'Venez tôt le matin ; gardez le récépissé, il sert de justificatif en attendant la carte.',
  ),
  P(
    'passeport',
    'Passeport',
    'identite',
    'Direction de l’émigration et de l’immigration',
    [
      'Copie intégrale d’acte de naissance',
      'Carte nationale d’identité',
      'Certificat de nationalité',
      'Photos d’identité',
      'Ancien passeport, en cas de renouvellement',
      'Reçu des frais',
    ],
    'Prévoyez plusieurs semaines avant un voyage ; la prise d’empreintes se fait sur place.',
  ),
  P(
    'permis-conduire',
    'Permis de conduire',
    'transport',
    'Direction des transports terrestres (avec l’auto-école)',
    [
      'Carte nationale d’identité',
      'Certificat médical d’aptitude',
      'Photos d’identité',
      'Attestation de formation de l’auto-école',
    ],
    'L’auto-école dépose souvent le dossier pour vous : demandez-lui la liste à jour.',
  ),
  P(
    'carte-grise',
    'Carte grise (mutation d’un véhicule)',
    'transport',
    'Direction des transports terrestres',
    [
      'Acte de vente ou facture',
      'Ancienne carte grise',
      'Pièce d’identité du nouveau propriétaire',
      'Certificat de visite technique',
      'Attestation d’assurance',
    ],
    'Faites la mutation dès l’achat : le véhicule reste au nom de l’ancien propriétaire sinon.',
  ),
];

export const PROCEDURE_LIMITS = { maxOpen: 20, placeMax: 200, notesMax: 1000 } as const;

export function procedureGuide(id: string): ProcedureGuide {
  const p = PROCEDURES.find((x) => x.id === id);
  if (!p) throw new DomainError('unknown_procedure', 'Démarche inconnue');
  return p;
}

/** Pièces cochées : uniquement celles de la démarche, sans doublon, dans l'ordre du guide. */
export function normalizePieces(guide: ProcedureGuide, done: readonly string[]): string[] {
  for (const d of done)
    if (!guide.pieces.includes(d)) throw new DomainError('bad_pieces', `Pièce inconnue : ${d}`);
  return guide.pieces.filter((p) => done.includes(p));
}

/** Rappel la veille : rendez-vous à venir dans les 24 h. */
export const procedureReminderDue = (at: Date, now: Date) =>
  at.getTime() > now.getTime() && at.getTime() - now.getTime() <= 24 * 3_600_000;
