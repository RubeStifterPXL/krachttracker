-- Foute code-pogingen in totaal (ongeacht IP). Bij 5 missers vervallen alle openstaande
-- codes en gaat de teller terug naar 0. Elke nieuwe code zet de teller ook op 0.
ALTER TABLE auth_state ADD COLUMN enroll_failures INTEGER NOT NULL DEFAULT 0;
