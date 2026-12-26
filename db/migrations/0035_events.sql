-- Billetterie d'événements (concerts, matchs, spectacles, conférences). Un organisateur est une
-- boutique de type « events » : il publie ses événements et leurs catégories de billets (prix,
-- quota). L'acheteur paie par Mobile Money (séquestre) et reçoit un billet par entrée : un QR
-- code et son code de 6 caractères. À l'entrée, le contrôleur lit le QR code (ou saisit le
-- code) ; un billet ne passe qu'une fois. Six heures après le début, les billets sont « remis »
-- (48 h de réclamation), puis l'organisateur est payé, commission du rayon « Événements » déduite.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'event';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events'));

CREATE TABLE events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id   uuid NOT NULL REFERENCES seller_profiles (id),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  category    text NOT NULL
              CHECK (category IN ('concert', 'sport', 'spectacle', 'conference', 'festival', 'autre')),
  city        text NOT NULL CHECK (city IN ('Brazzaville', 'Pointe-Noire')),
  venue       text NOT NULL CHECK (char_length(venue) BETWEEN 3 AND 200),
  starts_at   timestamptz NOT NULL,
  poster_key  text,                              -- clé du stockage public (affiche)
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'held', 'cancelled')),
  cancel_reason text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_browse ON events (city, starts_at) WHERE status = 'scheduled';
CREATE INDEX events_seller ON events (seller_id, starts_at DESC);

CREATE TABLE event_tiers (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id  uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name      text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),   -- « Standard », « VIP »
  price     bigint NOT NULL CHECK (price BETWEEN 500 AND 500000),
  quota     int NOT NULL CHECK (quota BETWEEN 1 AND 20000),
  position  int NOT NULL DEFAULT 0
);
CREATE INDEX event_tiers_event ON event_tiers (event_id, position);

CREATE TABLE event_tickets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES orders (id),
  event_id      uuid NOT NULL REFERENCES events (id),
  tier_id       uuid NOT NULL REFERENCES event_tiers (id),
  holder_name   text NOT NULL CHECK (char_length(holder_name) BETWEEN 2 AND 80),
  code          text NOT NULL CHECK (code ~ '^[A-Z0-9]{6}$'),
  checked_in_at timestamptz,
  UNIQUE (event_id, code)
);
CREATE INDEX event_tickets_tier ON event_tickets (tier_id);
CREATE INDEX event_tickets_order ON event_tickets (order_id);

-- Événement figé dans la commande (titre, lieu, date, organisateur).
ALTER TABLE orders ADD COLUMN event jsonb;
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR ticket IS NOT NULL
  OR laundry IS NOT NULL
  OR event IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Rayon « Événements » (aussi dans db/seeds/reference.sql) : commission des organisateurs.
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000016', NULL, 'evenements', 'Événements', 12)
ON CONFLICT DO NOTHING;
