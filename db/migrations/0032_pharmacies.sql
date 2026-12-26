-- Pharmacies de garde. Une pharmacie est une boutique de type « pharmacy » (autorisé par la
-- 0029) ; elle déclare ses tours de garde, visibles de tous dans « Pharmacies de garde ».
-- Pendant une garde, ses commandes sont à accepter en 30 minutes (jour et nuit).
-- Seuls des produits sans ordonnance, rangés dans le rayon « Santé et pharmacie ».
CREATE TABLE pharmacy_duties (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id  uuid NOT NULL REFERENCES seller_profiles (id),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL CHECK (ends_at > starts_at),
  note       text CHECK (char_length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pharmacy_duties_period ON pharmacy_duties (ends_at, starts_at);
CREATE INDEX pharmacy_duties_seller ON pharmacy_duties (seller_id, starts_at);

-- Rayon « Santé et pharmacie » (aussi dans db/seeds/reference.sql).
INSERT INTO categories (id, parent_id, slug, name, position) VALUES
  ('10000000-0000-4000-8000-000000000011', NULL, 'sante', 'Santé et pharmacie', 9)
ON CONFLICT DO NOTHING;
