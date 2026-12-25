-- Courses au marché : le client écrit sa liste et fixe un budget ; il paie le budget et la
-- course (séquestre). Le livreur achète, saisit le montant réel avec la photo du ticket : le
-- reste du budget est remboursé aussitôt ; à la fin, le montant des achats et la part du
-- livreur vont au partenaire de livraison (qui a avancé l'argent).
--
-- Les nouvelles valeurs d'énumération ne sont pas utilisées dans ce fichier (une transaction).
ALTER TYPE order_kind ADD VALUE IF NOT EXISTS 'errand';
ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'errand_receipt';

-- Liste, budget, montant dépensé, ticket (clé privée), marché.
ALTER TABLE orders ADD COLUMN errand jsonb;

-- Journal de la course : achats faits au marché (montant du ticket).
ALTER TABLE delivery_events DROP CONSTRAINT delivery_events_kind_check;
ALTER TABLE delivery_events ADD CONSTRAINT delivery_events_kind_check
  CHECK (kind IN ('arrived', 'call', 'sms', 'absent', 'refused', 'incident', 'returned', 'purchase'));
