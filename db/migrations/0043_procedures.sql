-- Démarches administratives. Le guide (démarches, services, pièces) est dans le code
-- (@zandu/domain, PROCEDURES) ; chaque utilisateur suit ici ses dossiers : pièces réunies,
-- rendez-vous au guichet et lieu, notes ; un rappel part la veille du rendez-vous.
CREATE TABLE user_procedures (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id),
  procedure_id   text NOT NULL CHECK (char_length(procedure_id) BETWEEN 2 AND 60),
  pieces_done    text[] NOT NULL DEFAULT '{}',
  appointment_at timestamptz,
  place          text NOT NULL DEFAULT '' CHECK (char_length(place) <= 200),
  notes          text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  reminded_at    timestamptz,
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL
);
CREATE INDEX user_procedures_user ON user_procedures (user_id, created_at DESC);
CREATE INDEX user_procedures_reminders ON user_procedures (appointment_at)
  WHERE status = 'open' AND reminded_at IS NULL AND appointment_at IS NOT NULL;
