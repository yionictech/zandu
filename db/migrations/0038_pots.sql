-- Cagnottes et tontines.
--
-- Cagnotte : les dons passent par Zandu. Chaque don est un panier sans commande (checkouts.pot_id),
-- payé par Mobile Money ; l'argent va au compte « liability:pot:<id> » du grand livre. À la
-- clôture (par l'organisateur ou à la date limite), le solde est versé à l'organisateur, frais de
-- service déduits : un reversement de la table payouts, sans vendeur (payouts.pot_id). Un don
-- confirmé après la clôture est remboursé (paiement tardif).
--
-- Tontine : Zandu ne détient pas l'épargne. Membres, tour de rôle, échéances, déclarations de
-- paiement et confirmations de réception du bénéficiaire.

CREATE TABLE pots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         uuid NOT NULL REFERENCES users (id),
  code             text NOT NULL UNIQUE CHECK (code ~ '^[A-Z2-9]{6}$'),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  purpose          text NOT NULL CHECK (purpose IN ('mariage', 'deuil', 'anniversaire', 'sante', 'projet', 'autre')),
  goal             bigint CHECK (goal IS NULL OR goal BETWEEN 1000 AND 50000000),
  deadline         date NOT NULL,
  payout_operator  mobile_operator NOT NULL,
  payout_msisdn    text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  collected        bigint NOT NULL DEFAULT 0 CHECK (collected >= 0),
  donors           int NOT NULL DEFAULT 0,
  -- Frais déjà prélevés : un nouveau versement après un échec ne les reprend pas.
  fee_taken        bigint NOT NULL DEFAULT 0,
  closed_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pots_owner ON pots (owner_id, created_at DESC);
CREATE INDEX pots_open_deadline ON pots (deadline) WHERE status = 'open';

CREATE TABLE pot_donations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pot_id       uuid NOT NULL REFERENCES pots (id),
  checkout_id  uuid NOT NULL UNIQUE REFERENCES checkouts (id),
  donor_id     uuid NOT NULL REFERENCES users (id),
  amount       bigint NOT NULL CHECK (amount BETWEEN 500 AND 1000000),
  display_name text,                    -- null : don anonyme
  message      text CHECK (char_length(message) <= 300),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded')),
  paid_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pot_donations_pot ON pot_donations (pot_id, paid_at DESC) WHERE status = 'paid';

ALTER TABLE checkouts ADD COLUMN pot_id uuid REFERENCES pots (id);

ALTER TABLE payouts ALTER COLUMN seller_id DROP NOT NULL;
ALTER TABLE payouts ADD COLUMN pot_id uuid REFERENCES pots (id);
ALTER TABLE payouts ADD CONSTRAINT payouts_one_payee
  CHECK ((seller_id IS NULL) <> (pot_id IS NULL));

CREATE TABLE tontines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users (id),
  code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Z2-9]{6}$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 80),
  amount      bigint NOT NULL CHECK (amount BETWEEN 1000 AND 2000000),   -- par membre et par tour
  frequency   text NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  max_members int NOT NULL CHECK (max_members BETWEEN 2 AND 30),
  start_date  date,                                                     -- fixée au lancement
  status      text NOT NULL DEFAULT 'forming' CHECK (status IN ('forming', 'active', 'finished')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tontine_members (
  tontine_id uuid NOT NULL REFERENCES tontines (id),
  user_id    uuid NOT NULL REFERENCES users (id),
  position   int,                                                       -- tour de rôle (0 = premier)
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tontine_id, user_id),
  UNIQUE (tontine_id, position)
);
CREATE INDEX tontine_members_user ON tontine_members (user_id);

-- Une ligne par membre et par tour : déclaré par le payeur, confirmé par le bénéficiaire.
CREATE TABLE tontine_payments (
  tontine_id   uuid NOT NULL REFERENCES tontines (id),
  round        int NOT NULL CHECK (round >= 0),
  payer_id     uuid NOT NULL REFERENCES users (id),
  reference    text CHECK (char_length(reference) <= 80),
  declared_at  timestamptz,
  confirmed_at timestamptz,
  reminded_at  timestamptz,
  PRIMARY KEY (tontine_id, round, payer_id)
);
