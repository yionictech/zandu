-- Covoiturage entre villes. Un conducteur est une boutique de type « carpool » (un particulier
-- vérifié : pièce d'identité et permis) : il publie ses trajets comme une compagnie publie ses
-- départs, avec au plus 7 places. Les passagers paient leurs places d'avance (séquestre),
-- reçoivent un code chacun, que le conducteur saisit au départ ; il est payé 48 h après.
ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring', 'clinic', 'farm', 'carpool'));

ALTER TABLE bus_trips ADD COLUMN mode text NOT NULL DEFAULT 'bus'
  CHECK (mode IN ('bus', 'carpool'));
ALTER TABLE bus_trips ADD CONSTRAINT bus_trips_carpool_seats CHECK (mode = 'bus' OR seats <= 7);
DROP INDEX bus_trips_search;
CREATE INDEX bus_trips_search ON bus_trips (mode, from_city, to_city, departs_at)
  WHERE status = 'scheduled';
