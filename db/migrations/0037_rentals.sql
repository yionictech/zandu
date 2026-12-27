-- Location de voitures, avec ou sans chauffeur, à la journée. Un loueur est une boutique de type
-- « rental » : sa fiche (adresse de retrait, repère, conditions) et ses véhicules (catégorie,
-- places, boîte, prix d'un jour, chauffeur, caution). Le client réserve des jours et paie
-- d'avance (séquestre). Retrait : le loueur remet les clés contre le code du client. Retour : le
-- loueur confirme le retour du véhicule, 48 h de réclamation, puis il est payé, commission du
-- rayon « Location de véhicules » déduite. La caution se règle sur place, auprès du loueur.
-- Annulation remboursée jusqu'à 24 h avant le retrait ; véhicule jamais retiré : remboursé.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'rental';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental'));

CREATE TABLE rental_profiles (
  seller_id   uuid PRIMARY KEY REFERENCES seller_profiles (id),
  address     text NOT NULL CHECK (char_length(address) BETWEEN 3 AND 200),
  landmark    text NOT NULL DEFAULT '' CHECK (char_length(landmark) <= 200),
  conditions  text NOT NULL DEFAULT '' CHECK (char_length(conditions) <= 2000),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rental_vehicles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id     uuid NOT NULL REFERENCES seller_profiles (id),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  category      text NOT NULL CHECK (category IN ('citadine', 'berline', 'suv', 'pickup', 'minibus')),
  seats         int NOT NULL CHECK (seats BETWEEN 2 AND 30),
  automatic     boolean NOT NULL DEFAULT false,
  air_con       boolean NOT NULL DEFAULT true,
  description   text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  price         bigint NOT NULL CHECK (price BETWEEN 10000 AND 500000),       -- par jour
  driver        text NOT NULL DEFAULT 'optional' CHECK (driver IN ('no', 'optional', 'always')),
  driver_price  bigint NOT NULL DEFAULT 0 CHECK (driver_price BETWEEN 0 AND 100000), -- par jour
  deposit       bigint NOT NULL DEFAULT 0 CHECK (deposit BETWEEN 0 AND 2000000),     -- sur place
  photo_key     text,
  active        boolean NOT NULL DEFAULT true,
  position      int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rental_vehicles_seller ON rental_vehicles (seller_id, position) WHERE active;

-- Jours réservés : une ligne par commande ; un véhicule ne sert qu'une location à la fois.
CREATE TABLE vehicle_bookings (
  order_id   uuid PRIMARY KEY REFERENCES orders (id),
  vehicle_id uuid NOT NULL REFERENCES rental_vehicles (id),
  start_date date NOT NULL,
  end_date   date NOT NULL CHECK (end_date > start_date)
);
CREATE INDEX vehicle_bookings_vehicle ON vehicle_bookings (vehicle_id, start_date, end_date);

-- Location figée dans la commande (loueur, véhicule, dates, chauffeur, retrait, retour).
ALTER TABLE orders ADD COLUMN rental jsonb;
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
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Location de véhicules » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000018', NULL, 'location-vehicules', 'Location de véhicules', 14)
ON CONFLICT DO NOTHING;
