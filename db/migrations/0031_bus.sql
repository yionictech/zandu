-- Billets de bus interurbains. Une compagnie est une boutique de type « bus » : elle publie ses
-- départs (ville, heure, prix, places) ; le voyageur paie ses places par Mobile Money
-- (séquestre) et reçoit un code par passager ; le contrôleur saisit le code à l'embarquement.
-- Au départ du car, la commande est « remise » (48 h de réclamation) puis la compagnie est
-- payée comme un vendeur, commission de la catégorie « Transport » déduite.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'ticket';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus'));

CREATE TABLE bus_trips (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id   uuid NOT NULL REFERENCES seller_profiles (id),
  from_city   text NOT NULL,
  to_city     text NOT NULL CHECK (to_city <> from_city),
  departs_at  timestamptz NOT NULL,
  duration_minutes int NOT NULL CHECK (duration_minutes BETWEEN 30 AND 2880),
  fare        bigint NOT NULL CHECK (fare > 0),
  seats       int NOT NULL CHECK (seats BETWEEN 1 AND 120),
  bus_label   text CHECK (char_length(bus_label) <= 60),   -- « Car climatisé 70 places »
  departure_point text NOT NULL CHECK (char_length(departure_point) BETWEEN 3 AND 200),
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'departed', 'cancelled')),
  cancel_reason text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bus_trips_search ON bus_trips (from_city, to_city, departs_at) WHERE status = 'scheduled';
CREATE INDEX bus_trips_seller ON bus_trips (seller_id, departs_at DESC);

CREATE TABLE bus_tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES orders (id),
  trip_id         uuid NOT NULL REFERENCES bus_trips (id),
  seat            int NOT NULL CHECK (seat > 0),
  passenger_name  text NOT NULL CHECK (char_length(passenger_name) BETWEEN 2 AND 80),
  passenger_phone text NOT NULL,
  code            text NOT NULL CHECK (code ~ '^[A-Z0-9]{6}$'),
  boarded_at      timestamptz,
  UNIQUE (trip_id, code)
);
CREATE INDEX bus_tickets_trip ON bus_tickets (trip_id, seat);
CREATE INDEX bus_tickets_order ON bus_tickets (order_id);

-- Trajet figé dans la commande (villes, heure, compagnie, point de départ).
ALTER TABLE orders ADD COLUMN ticket jsonb;
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR ticket IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Transport » (aussi dans db/seeds/reference.sql) : commission des compagnies.
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000010', NULL, 'transport', 'Transport', 8)
ON CONFLICT DO NOTHING;
