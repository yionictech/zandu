-- Hôtels et maisons d'hôtes. Un établissement est une boutique de type « hotel » : sa fiche
-- (hôtel ou maison d'hôtes, adresse, repère, équipements) et ses types de chambres (prix par
-- nuit, nombre de chambres identiques). Le client réserve des nuits et paie d'avance
-- (séquestre). À la réception, l'hôte remet la clé contre le code du client : arrivée confirmée,
-- 48 h de réclamation, puis l'hôte est payé, commission du rayon « Hébergement » déduite.
-- Annulation remboursée jusqu'à 48 h avant l'arrivée ; client jamais venu : remboursé.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'stay';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel'));

CREATE TABLE hotel_profiles (
  seller_id   uuid PRIMARY KEY REFERENCES seller_profiles (id),
  kind        text NOT NULL DEFAULT 'hotel' CHECK (kind IN ('hotel', 'guesthouse')),
  address     text NOT NULL CHECK (char_length(address) BETWEEN 3 AND 200),
  landmark    text NOT NULL DEFAULT '' CHECK (char_length(landmark) <= 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  amenities   text[] NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hotel_rooms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id   uuid NOT NULL REFERENCES seller_profiles (id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),   -- « Chambre double »
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  guests      int NOT NULL CHECK (guests BETWEEN 1 AND 10),
  price       bigint NOT NULL CHECK (price BETWEEN 3000 AND 1000000),     -- par nuit
  quantity    int NOT NULL CHECK (quantity BETWEEN 1 AND 200),            -- chambres identiques
  photo_key   text,
  active      boolean NOT NULL DEFAULT true,
  position    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hotel_rooms_seller ON hotel_rooms (seller_id, position) WHERE active;

-- Nuits réservées : une ligne par commande ; la disponibilité se compte nuit par nuit.
CREATE TABLE room_bookings (
  order_id  uuid PRIMARY KEY REFERENCES orders (id),
  room_id   uuid NOT NULL REFERENCES hotel_rooms (id),
  check_in  date NOT NULL,
  check_out date NOT NULL CHECK (check_out > check_in),
  rooms     int NOT NULL CHECK (rooms BETWEEN 1 AND 5)
);
CREATE INDEX room_bookings_room ON room_bookings (room_id, check_in, check_out);

-- Séjour figé dans la commande (établissement, chambre, dates, arrivée confirmée).
ALTER TABLE orders ADD COLUMN stay jsonb;
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR ticket IS NOT NULL
  OR laundry IS NOT NULL
  OR event IS NOT NULL
  OR stay IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Hébergement » (aussi dans db/seeds/reference.sql) : commission des établissements.
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000017', NULL, 'hebergement', 'Hébergement', 13)
ON CONFLICT DO NOTHING;
