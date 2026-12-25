-- Recharges et factures : crédit et forfaits Airtel / MTN, factures (électricité prépayée, eau,
-- télévision). Une commande de type « service », payée en séquestre comme un achat, exécutée
-- par un fournisseur juste après le paiement (crédit envoyé, facture réglée, code du compteur),
-- ou annulée et remboursée si le fournisseur refuse.
--
-- La nouvelle valeur d'énumération n'est pas utilisée dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'service';

-- Type, opérateur ou facturier, numéro ou référence, libellé, réponse du fournisseur.
ALTER TABLE orders ADD COLUMN service jsonb;

-- Une recharge ne passe ni par un vendeur ni par un livreur.
ALTER TABLE orders DROP CONSTRAINT orders_errand_fields;
ALTER TABLE orders ADD CONSTRAINT orders_errand_fields CHECK (
  kind = 'shop'
  OR service IS NOT NULL
  OR (pickup_zone_id IS NOT NULL AND pickup_address IS NOT NULL
      AND commission_total = 0 AND delivery_mode = 'home'
      AND (kind <> 'parcel' OR (parcel IS NOT NULL AND items_subtotal = 0)))
);

-- Service exécuté : terminé dès le paiement (pas de livraison ni de fenêtre de litige).
INSERT INTO order_status_transitions (from_status, to_status) VALUES ('paid', 'completed');
CREATE INDEX orders_services_to_run ON orders (paid_at) WHERE service IS NOT NULL AND status = 'paid';
