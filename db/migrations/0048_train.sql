-- Billets de train. Une compagnie ferroviaire est une boutique de type « train » : elle publie
-- ses départs sur la ligne Pointe-Noire – Dolisie – Nkayi – Madingou – Brazzaville, un départ
-- par classe (1re, 2e). Même réservation que le bus : places payées d'avance (séquestre), un
-- code par passager, contrôlé à quai ; la place est donnée en voiture et numéro (B2 · 17).
ALTER TABLE seller_profiles DROP CONSTRAINT seller_profiles_shop_type_check;
ALTER TABLE seller_profiles ADD CONSTRAINT seller_profiles_shop_type_check
  CHECK (shop_type IN ('shop', 'restaurant', 'artisan', 'pharmacy', 'bus', 'pressing', 'events',
                       'hotel', 'rental', 'tutoring', 'clinic', 'farm', 'carpool', 'wholesale',
                       'train'));

ALTER TABLE bus_trips DROP CONSTRAINT bus_trips_mode_check;
ALTER TABLE bus_trips ADD CONSTRAINT bus_trips_mode_check
  CHECK (mode IN ('bus', 'carpool', 'train'));
-- Un train compte jusqu'à 600 places ; un car 120 au plus.
ALTER TABLE bus_trips DROP CONSTRAINT bus_trips_seats_check;
ALTER TABLE bus_trips ADD CONSTRAINT bus_trips_seats_check
  CHECK (seats BETWEEN 1 AND 600 AND (mode = 'train' OR seats <= 120));
ALTER TABLE bus_trips ADD COLUMN travel_class text CHECK (travel_class IN ('first', 'second'));
ALTER TABLE bus_trips ADD CONSTRAINT bus_trips_train_class
  CHECK ((mode = 'train') = (travel_class IS NOT NULL));
-- Seul le covoiturage est limité à 7 places.
ALTER TABLE bus_trips DROP CONSTRAINT bus_trips_carpool_seats;
ALTER TABLE bus_trips ADD CONSTRAINT bus_trips_carpool_seats CHECK (mode <> 'carpool' OR seats <= 7);
