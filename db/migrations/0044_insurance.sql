-- Petites assurances. Les formules sont dans le code (@zandu/domain, INSURANCE_PLANS) ; un
-- contrat appartient à l'utilisateur qui le paie (l'assuré peut être un proche). Chaque
-- mensualité est une commande de service (Mobile Money) : une fois exécutée, l'échéance du
-- contrat est prolongée ; le premier paiement l'active et lui donne un numéro d'attestation.
-- L'assureur partenaire porte le risque et instruit les sinistres déclarés ici.
CREATE TABLE insurance_policies (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id),
  plan_id         text NOT NULL CHECK (char_length(plan_id) BETWEEN 2 AND 40),
  insured_name    text NOT NULL CHECK (char_length(insured_name) BETWEEN 2 AND 80),
  insured_phone   text NOT NULL,
  detail          text CHECK (char_length(detail) <= 120),
  certificate_no  text UNIQUE,
  covered_from    date,
  paid_until      date,
  cancelled_at    timestamptz,
  reminded_for    date,
  created_at      timestamptz NOT NULL
);
CREATE INDEX insurance_policies_user ON insurance_policies (user_id, created_at DESC);
CREATE INDEX insurance_policies_due ON insurance_policies (paid_until) WHERE cancelled_at IS NULL;

CREATE TABLE insurance_claims (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id    uuid NOT NULL REFERENCES insurance_policies (id),
  occurred_on  date NOT NULL,
  description  text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 1000),
  amount       bigint NOT NULL CHECK (amount > 0),
  status       text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'accepted', 'rejected')),
  created_at   timestamptz NOT NULL
);
CREATE INDEX insurance_claims_policy ON insurance_claims (policy_id, created_at DESC);
