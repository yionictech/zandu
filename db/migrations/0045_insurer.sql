-- Espace assureur : l'assureur partenaire se connecte au back-office (rôle « insurer », second
-- facteur obligatoire comme le personnel) et instruit les sinistres déclarés dans l'appli :
-- acceptation (montant retenu) ou refus motivé, puis versement de l'indemnité, qu'il fait
-- lui-même par Mobile Money et confirme ici avec sa référence. L'argent ne passe pas par
-- Zandu : rien n'est écrit au grand livre.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'insurer';
ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'claim_photo';

ALTER TABLE insurance_claims
  ADD COLUMN photo_keys       text[] NOT NULL DEFAULT '{}',
  ADD COLUMN approved_amount  bigint CHECK (approved_amount > 0),
  ADD COLUMN decision_note    text CHECK (char_length(decision_note) <= 500),
  ADD COLUMN decided_at       timestamptz,
  ADD COLUMN decided_by       uuid REFERENCES users (id),
  ADD COLUMN paid_at          timestamptz,
  ADD COLUMN payout_reference text CHECK (char_length(payout_reference) <= 60),
  DROP CONSTRAINT insurance_claims_status_check,
  ADD CONSTRAINT insurance_claims_status_check
    CHECK (status IN ('submitted', 'accepted', 'rejected', 'paid'));
CREATE INDEX insurance_claims_queue ON insurance_claims (status, created_at);
