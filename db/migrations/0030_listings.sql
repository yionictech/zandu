-- Petites annonces entre particuliers : emplois, logements, véhicules, objets d'occasion.
-- Pas de paiement par Zandu : on se contacte par la messagerie de l'annonce, sans montrer son
-- numéro. Une annonce dure 30 jours (renouvelable) ; trois signalements la masquent jusqu'à
-- la décision du support.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'listing_photo';

CREATE TABLE listings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id),
  kind         text NOT NULL CHECK (kind IN ('job', 'housing', 'vehicle', 'item')),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 120),
  description  text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 3000),
  price        bigint CHECK (price IS NULL OR price > 0),
  price_period text NOT NULL DEFAULT 'once' CHECK (price_period IN ('once', 'month')),
  zone_id      uuid NOT NULL REFERENCES delivery_zones (id),
  photos       jsonb NOT NULL DEFAULT '[]',   -- clés du stockage public, dans l'ordre
  status       text NOT NULL DEFAULT 'active'
               CHECK (status IN ('active', 'closed', 'hidden', 'removed')),
  close_reason text,
  report_count int NOT NULL DEFAULT 0,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX listings_browse ON listings (kind, created_at DESC) WHERE status = 'active';
CREATE INDEX listings_owner ON listings (user_id, created_at DESC);
CREATE INDEX listings_reported ON listings (report_count DESC) WHERE status = 'hidden';

CREATE TABLE listing_reports (
  listing_id  uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users (id),
  reason      text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (listing_id, reporter_id)
);

-- Messagerie d'une annonce : une conversation par personne intéressée (buyer_id).
CREATE TABLE listing_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  buyer_id   uuid NOT NULL REFERENCES users (id),
  sender_id  uuid NOT NULL REFERENCES users (id),
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX listing_messages_thread ON listing_messages (listing_id, buyer_id, created_at);
CREATE INDEX listing_messages_buyer ON listing_messages (buyer_id, created_at DESC);

-- Les photos d'annonce sont publiques, comme les photos produits ('listing_photo' n'est pas
-- comparé ici : valeur ajoutée dans cette même transaction).
ALTER TABLE uploads DROP CONSTRAINT uploads_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_check
  CHECK ((bucket = 'public') = (purpose::text IN ('product_photo', 'listing_photo')));
