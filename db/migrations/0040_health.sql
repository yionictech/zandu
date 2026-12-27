-- Santé : rendez-vous chez le médecin. Un cabinet est une boutique de type « clinic » : sa fiche
-- (praticien, spécialité, adresse, mode de paiement accepté, heures de consultation par jour)
-- et ses actes (consultation, contrôle… avec durée et prix). Le patient prend un créneau libre
-- et paie soit d'avance par Mobile Money (commande « appointment » en séquestre, médecin payé
-- 48 h après la consultation marquée faite), soit sur place (aucune commande : le rendez-vous
-- seul). Rappel la veille ; annulation jusqu'à 2 h avant (remboursée si payée d'avance).
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'appointment';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring', 'clinic'));

CREATE TABLE clinic_profiles (
  seller_id    uuid PRIMARY KEY REFERENCES seller_profiles (id),
  practitioner text NOT NULL CHECK (char_length(practitioner) BETWEEN 3 AND 100),
  specialty    text NOT NULL CHECK (specialty IN ('generaliste', 'pediatre', 'gynecologue',
                                                  'dentiste', 'ophtalmologue', 'dermatologue',
                                                  'cardiologue', 'autre')),
  address      text NOT NULL CHECK (char_length(address) BETWEEN 3 AND 200),
  landmark     text NOT NULL DEFAULT '' CHECK (char_length(landmark) <= 200),
  about        text NOT NULL DEFAULT '' CHECK (char_length(about) <= 1000),
  payment      text NOT NULL DEFAULT 'both' CHECK (payment IN ('both', 'online', 'onsite')),
  hours        jsonb NOT NULL DEFAULT '[]',                        -- [{day, from, to}]
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clinic_services (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id  uuid NOT NULL REFERENCES seller_profiles (id),
  title      text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  minutes    int NOT NULL CHECK (minutes IN (15, 20, 30, 45, 60)),
  price      bigint NOT NULL CHECK (price BETWEEN 2000 AND 200000),
  active     boolean NOT NULL DEFAULT true,
  position   int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_services_seller ON clinic_services (seller_id, position) WHERE active;

-- Un rendez-vous, payé d'avance (order_id) ou sur place. L'état d'un rendez-vous payé d'avance
-- suit sa commande ; « status » sert aux rendez-vous sur place.
CREATE TABLE appointments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id    uuid NOT NULL REFERENCES seller_profiles (id),
  service_id   uuid NOT NULL REFERENCES clinic_services (id),
  patient_id   uuid NOT NULL REFERENCES users (id),
  patient_name text NOT NULL CHECK (char_length(patient_name) BETWEEN 2 AND 80),
  reason       text CHECK (char_length(reason) <= 300),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL CHECK (ends_at > starts_at),
  pay          text NOT NULL CHECK (pay IN ('online', 'onsite')),
  order_id     uuid UNIQUE REFERENCES orders (id),
  status       text NOT NULL DEFAULT 'booked'
               CHECK (status IN ('booked', 'done', 'no_show', 'cancelled')),
  reminded_at  timestamptz,
  done_at      timestamptz,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((pay = 'online') = (order_id IS NOT NULL))
);
CREATE INDEX appointments_seller ON appointments (seller_id, starts_at);
CREATE INDEX appointments_patient ON appointments (patient_id, starts_at DESC);

-- Rendez-vous figé dans la commande payée d'avance (cabinet, acte, patient, heure).
ALTER TABLE orders ADD COLUMN appointment jsonb;
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR ticket IS NOT NULL
  OR laundry IS NOT NULL
  OR event IS NOT NULL
  OR stay IS NOT NULL
  OR rental IS NOT NULL
  OR lesson IS NOT NULL
  OR appointment IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Santé » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000020', NULL, 'sante-rendez-vous', 'Santé : rendez-vous', 16)
ON CONFLICT DO NOTHING;
