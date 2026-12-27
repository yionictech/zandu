-- Vente directe agricole. Un producteur est une boutique de type « farm » : sa fiche (village,
-- département, productions, jours de marché, présentation). Ses produits sont des produits
-- ordinaires (panier, paiement bloqué jusqu'à la remise, livraison ou point relais), rangés dans
-- le rayon « Produits de la ferme », avec l'unité de vente du marché et la date de récolte.
ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring', 'clinic', 'farm'));
CREATE INDEX seller_profiles_farms ON seller_profiles (city) WHERE shop_type = 'farm';

CREATE TABLE farm_profiles (
  seller_id   uuid PRIMARY KEY REFERENCES seller_profiles (id),
  village     text NOT NULL CHECK (char_length(village) BETWEEN 2 AND 100),
  department  text NOT NULL DEFAULT '' CHECK (char_length(department) <= 100),
  crops       text[] NOT NULL CHECK (cardinality(crops) BETWEEN 1 AND 6),
  market      text NOT NULL DEFAULT '' CHECK (char_length(market) <= 100),
  market_days int[] NOT NULL DEFAULT '{}',
  about       text NOT NULL DEFAULT '' CHECK (char_length(about) <= 1000),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX farm_profiles_crops ON farm_profiles USING gin (crops);

-- Unité de vente (prix au kg, au régime, au sac…) et date de récolte, pour tout produit.
ALTER TABLE products ADD COLUMN unit text
  CHECK (unit IS NULL OR unit IN ('kg', 'regime', 'sac', 'tas', 'botte', 'panier', 'litre',
                                  'douzaine', 'piece'));
ALTER TABLE products ADD COLUMN harvested_at date;

-- Rayon « Produits de la ferme » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000021', NULL, 'produits-ferme', 'Produits de la ferme', 17)
ON CONFLICT DO NOTHING;
