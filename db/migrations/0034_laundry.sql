-- Pressing à domicile. Un pressing est une boutique de type « pressing » ; ses produits (rayon
-- « Pressing ») sont ses prix à la pièce. Le client choisit ses pièces et un créneau de collecte,
-- paie (séquestre) ; le coursier du pressing collecte, le pressing lave et repasse, puis
-- rapporte le linge : le client donne son code de remise, le pressing est payé après 48 h.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'laundry';

ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing'));
CREATE INDEX seller_profiles_pressings ON seller_profiles (city) WHERE shop_type = 'pressing';

-- Créneau de collecte, repères, étapes (collecté, prêt et en route) figés dans la commande.
ALTER TABLE orders ADD COLUMN laundry jsonb;
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR booking IS NOT NULL
  OR ticket IS NOT NULL
  OR laundry IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);
CREATE INDEX orders_laundry_open ON orders ((laundry->>'collectAt'))
  WHERE laundry IS NOT NULL AND status = 'preparing';

-- Rayon « Pressing » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000015', NULL, 'pressing', 'Pressing', 11)
ON CONFLICT DO NOTHING;
