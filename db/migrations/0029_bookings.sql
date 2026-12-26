-- Artisans à domicile : plombier, électricien, coiffure, ménage… Le client demande un devis
-- pour une prestation ; l'artisan répond par un prix et un créneau ; le client paie (séquestre)
-- et, le travail fini, donne à l'artisan le code reçu par SMS. Le paiement est libéré comme
-- pour un achat (48 h de réclamation, ou plus tôt si le client confirme).
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'booking';

-- Types de boutique : artisan (prestations à domicile) et pharmacie (pharmacies de garde).
ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy'));
CREATE INDEX seller_profiles_artisans ON seller_profiles (city) WHERE shop_type = 'artisan';

CREATE TABLE booking_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id     uuid NOT NULL REFERENCES users (id),
  seller_id    uuid NOT NULL REFERENCES seller_profiles (id),
  product_id   uuid NOT NULL REFERENCES products (id),
  description  text NOT NULL CHECK (char_length(description) BETWEEN 5 AND 1000),
  zone_id      uuid NOT NULL REFERENCES delivery_zones (id),
  address      jsonb NOT NULL,           -- nom, téléphone, repère, carte
  wanted_at    timestamptz NOT NULL,     -- quand le client voudrait l'intervention
  status       text NOT NULL DEFAULT 'requested'
               CHECK (status IN ('requested', 'quoted', 'declined', 'accepted', 'cancelled')),
  quote_amount bigint CHECK (quote_amount IS NULL OR quote_amount > 0),
  quote_note   text CHECK (char_length(quote_note) <= 500),
  slot_at      timestamptz,              -- créneau proposé par l'artisan
  quoted_at    timestamptz,
  decline_reason text,
  order_id     uuid REFERENCES orders (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'quoted' OR (quote_amount IS NOT NULL AND slot_at IS NOT NULL))
);
CREATE INDEX booking_requests_seller ON booking_requests (seller_id, status, created_at DESC);
CREATE INDEX booking_requests_buyer ON booking_requests (buyer_id, created_at DESC);

-- Rendez-vous figé dans la commande : demande, créneau, description.
ALTER TABLE orders ADD COLUMN booking jsonb;

-- Une prestation d'artisan a un vrai vendeur et une commission, sans enlèvement par un livreur.
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Travail terminé (code du client saisi par l'artisan) : en préparation -> remise.
INSERT INTO order_status_transitions (from_status, to_status) VALUES ('preparing', 'delivered');

-- Rayon « Services à domicile » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000009', NULL, 'services-domicile', 'Services à domicile', 7)
ON CONFLICT DO NOTHING;
