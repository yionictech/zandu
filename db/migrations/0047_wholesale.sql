-- Réassort chez les grossistes. Un grossiste est une boutique de type « wholesale » : il vend
-- au carton (prix du carton, nombre d'unités par carton) avec un minimum de cartons par
-- commande. Ses produits restent des produits ordinaires (panier, paiement bloqué, livraison :
-- un seul frais de livraison par grossiste, quel que soit le nombre de cartons).
ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring', 'clinic', 'farm', 'carpool', 'wholesale'));
CREATE INDEX seller_profiles_wholesalers ON seller_profiles (city) WHERE shop_type = 'wholesale';

-- Unités par carton (null : vendu à l'unité) et minimum de cartons par commande, pour tout produit.
ALTER TABLE products ADD COLUMN pack_size int CHECK (pack_size IS NULL OR pack_size BETWEEN 2 AND 1000);
ALTER TABLE products ADD COLUMN min_quantity int NOT NULL DEFAULT 1 CHECK (min_quantity BETWEEN 1 AND 50);
