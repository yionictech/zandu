-- Ordonnances en pharmacie. Le client envoie les photos de son ordonnance à une pharmacie
-- (boutique « pharmacy ») avec son adresse de livraison ; le pharmacien répond par un devis
-- ligne à ligne, ou refuse. Payé, le devis devient une commande ordinaire de la pharmacie
-- (argent bloqué, préparation, livreur, code de remise, pharmacie payée après la remise) :
-- une ligne de commande par médicament, rattachée au produit interne « Médicaments sur
-- ordonnance » de la pharmacie (jamais affiché au catalogue ni dans ses produits).
ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'prescription_photo';

ALTER TABLE products ADD COLUMN internal boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX products_internal_one ON products (seller_id) WHERE internal;

CREATE TABLE prescription_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id       uuid NOT NULL REFERENCES users (id),
  seller_id      uuid NOT NULL REFERENCES seller_profiles (id),
  photo_keys     text[] NOT NULL CHECK (cardinality(photo_keys) BETWEEN 1 AND 3),
  note           text CHECK (char_length(note) <= 500),
  zone_id        uuid NOT NULL REFERENCES delivery_zones (id),
  address        jsonb NOT NULL,            -- nom, téléphone, repère
  status         text NOT NULL DEFAULT 'requested'
                 CHECK (status IN ('requested', 'quoted', 'declined', 'accepted', 'cancelled')),
  quote_lines    jsonb,                     -- [{ name, quantity, unitPrice, substitute }]
  quote_total    bigint CHECK (quote_total > 0),
  delivery_fee   bigint CHECK (delivery_fee >= 0),
  quote_note     text CHECK (char_length(quote_note) <= 500),
  quoted_at      timestamptz,
  decline_reason text CHECK (char_length(decline_reason) <= 300),
  order_id       uuid REFERENCES orders (id),
  created_at     timestamptz NOT NULL,
  CHECK (status <> 'quoted' OR (quote_lines IS NOT NULL AND quote_total IS NOT NULL))
);
CREATE INDEX prescription_requests_seller ON prescription_requests (seller_id, status, created_at DESC);
CREATE INDEX prescription_requests_buyer ON prescription_requests (buyer_id, created_at DESC);
