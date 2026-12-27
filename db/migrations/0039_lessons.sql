-- Cours et soutien scolaire. Un professeur est une boutique de type « tutoring » : sa fiche
-- (présentation, quartiers où il se déplace) et ses cours (matière, niveau, lieu, durée, prix
-- d'une séance, créneaux de la semaine). Le parent réserve une séance ou un forfait de 4 ou 8
-- séances (une par semaine au même créneau) et paie tout d'avance : une commande « lesson » par
-- séance, dans le même panier, en séquestre. Après l'heure de fin, le professeur marque la
-- séance faite : 48 h de réclamation, puis il est payé, commission du rayon « Cours et soutien
-- scolaire » déduite. Annulable (remboursée) jusqu'à 24 h avant ; jamais marquée faite 48 h
-- après la fin : remboursée.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'lesson';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring'));

CREATE TABLE tutor_profiles (
  seller_id   uuid PRIMARY KEY REFERENCES seller_profiles (id),
  bio         text NOT NULL CHECK (char_length(bio) BETWEEN 10 AND 2000),
  areas       text NOT NULL DEFAULT '' CHECK (char_length(areas) <= 300),  -- quartiers desservis
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tutor_courses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id   uuid NOT NULL REFERENCES seller_profiles (id),
  subject     text NOT NULL CHECK (subject IN ('maths', 'francais', 'anglais', 'physique', 'svt',
                                               'informatique', 'musique', 'autre')),
  level       text NOT NULL CHECK (level IN ('primaire', 'college', 'lycee', 'superieur', 'adulte')),
  mode        text NOT NULL CHECK (mode IN ('home', 'online', 'tutor')),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  minutes     int NOT NULL CHECK (minutes IN (60, 90, 120)),
  price       bigint NOT NULL CHECK (price BETWEEN 1000 AND 100000),          -- par séance
  slots       jsonb NOT NULL DEFAULT '[]',                                     -- [{day, time}]
  active      boolean NOT NULL DEFAULT true,
  position    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tutor_courses_seller ON tutor_courses (seller_id, position) WHERE active;

-- Une ligne par séance réservée : un professeur ne donne qu'une séance à la fois.
CREATE TABLE lesson_bookings (
  order_id   uuid PRIMARY KEY REFERENCES orders (id),
  seller_id  uuid NOT NULL REFERENCES seller_profiles (id),
  course_id  uuid NOT NULL REFERENCES tutor_courses (id),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL CHECK (ends_at > starts_at)
);
CREATE INDEX lesson_bookings_seller ON lesson_bookings (seller_id, starts_at);

-- Séance figée dans la commande (professeur, cours, élève, lieu, horaire, séance n / total).
ALTER TABLE orders ADD COLUMN lesson jsonb;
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
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Cours et soutien scolaire » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000019', NULL, 'cours-soutien-scolaire', 'Cours et soutien scolaire', 15)
ON CONFLICT DO NOTHING;
