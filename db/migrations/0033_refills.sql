-- Gaz et eau livrés. Les dépôts vendent dans le rayon « Gaz et eau » (bouteilles avec l'option
-- « Échange » ou « Consigne », bidons d'eau) ; la livraison est une livraison ordinaire.
-- Un abonnement rappelle au client de recommander tous les 7, 14, 21 ou 30 jours : il garde le
-- produit, les choix, la quantité et l'adresse ; le client paie chaque recharge lui-même.
CREATE TABLE refill_subscriptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id      uuid NOT NULL REFERENCES users (id),
  product_id    uuid NOT NULL REFERENCES products (id),
  options       jsonb CHECK (options IS NULL OR jsonb_typeof(options) = 'array'),
  quantity      int NOT NULL CHECK (quantity BETWEEN 1 AND 4),
  every_days    int NOT NULL CHECK (every_days IN (7, 14, 21, 30)),
  delivery      jsonb NOT NULL,
  next_at       timestamptz NOT NULL,
  reminded_at   timestamptz,
  last_order_at timestamptz,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refill_subscriptions_due ON refill_subscriptions (next_at) WHERE active;
CREATE INDEX refill_subscriptions_buyer ON refill_subscriptions (buyer_id, created_at);

-- Rayon « Gaz et eau », avec « Gaz » et « Eau » (aussi dans db/seeds/reference.sql) ; marge
-- faible sur le gaz : commission de 5 %.
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000012', NULL, 'gaz-eau', 'Gaz et eau', 10),
  ('10000000-0000-4000-8000-000000000013', '10000000-0000-4000-8000-000000000012', 'gaz', 'Gaz', 1),
  ('10000000-0000-4000-8000-000000000014', '10000000-0000-4000-8000-000000000012', 'eau', 'Eau', 2)
ON CONFLICT DO NOTHING;
INSERT INTO commission_rules (scope, category_id, rate_bps, valid_from, note)
SELECT 'category', '10000000-0000-4000-8000-000000000012', 500, '2026-01-01', 'Gaz et eau'
-- Seulement sur une base déjà chargée : sur une base neuve, le chargement des données de
-- référence (qui ne se fait que si commission_rules est vide) pose ce taux lui-même.
WHERE EXISTS (SELECT 1 FROM commission_rules WHERE scope = 'default')
  AND NOT EXISTS (SELECT 1 FROM commission_rules
                  WHERE category_id = '10000000-0000-4000-8000-000000000012');
