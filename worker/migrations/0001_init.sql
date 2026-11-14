-- Krachttracker — basisschema.
--
-- Regels voor ALLE gesyncte tabellen:
--  * id         = client-UUID, de ENIGE harde sleutel. Geen andere UNIQUE-constraints en
--                 geen foreign keys: rijen komen in willekeurige volgorde binnen.
--  * updated_at = tijdstip van de laatste wijziging op de client (ISO-8601 UTC met ms;
--                 lexicografisch sorteerbaar). Last-write-wins.
--  * deleted_at = tombstone. Rijen worden nooit echt verwijderd.
--  * server_seq = volgnummer van de push die de rij het laatst wijzigde; pull-cursor.
--  * Geneste waarden (ranges, lijsten) staan als JSON-tekst.

CREATE TABLE sync_state (
  id  INTEGER PRIMARY KEY CHECK (id = 1),
  seq INTEGER NOT NULL
);
INSERT INTO sync_state (id, seq) VALUES (1, 0);

CREATE TABLE exercises (
  id                      TEXT PRIMARY KEY,
  name                    TEXT NOT NULL,
  increment_kg            REAL NOT NULL,
  set_count               INTEGER NOT NULL,
  default_range           TEXT NOT NULL,           -- {"min":6,"max":10}
  same_range_for_all_sets INTEGER NOT NULL,        -- 0/1
  set_ranges              TEXT NOT NULL,           -- {"2":{"min":8,"max":12}}
  start_weight_kg         REAL,
  primary_muscles         TEXT NOT NULL,           -- ["borst"]
  secondary_muscles       TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  deleted_at              TEXT,
  server_seq              INTEGER NOT NULL
);

CREATE TABLE templates (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL
);

CREATE TABLE template_days (
  id           TEXT PRIMARY KEY,
  template_id  TEXT NOT NULL,
  name         TEXT NOT NULL,
  position     INTEGER NOT NULL,
  exercise_ids TEXT NOT NULL,                      -- ["uuid", ...] in volgorde
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  server_seq   INTEGER NOT NULL
);

CREATE TABLE sessions (
  id              TEXT PRIMARY KEY,
  started_at      TEXT NOT NULL,
  template_day_id TEXT,
  note            TEXT,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT,
  server_seq      INTEGER NOT NULL
);

-- Bewust GEEN UNIQUE op (session_id, exercise_id, is_warmup, set_number): een delete +
-- nieuwe set, of een hernummering, kan in elke volgorde binnenkomen. De canonieke
-- historie in /core kiest per slot de nieuwste levende set.
CREATE TABLE sets (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  exercise_id TEXT NOT NULL,
  set_number  INTEGER NOT NULL,
  is_warmup   INTEGER NOT NULL,                    -- 0/1
  weight_kg   REAL NOT NULL,
  reps        INTEGER NOT NULL,
  rir         INTEGER,
  note        TEXT,
  range       TEXT NOT NULL,                       -- snapshot {"min":6,"max":10}
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  server_seq  INTEGER NOT NULL
);

CREATE TABLE bodyweight (
  id         TEXT PRIMARY KEY,
  date       TEXT NOT NULL,                        -- YYYY-MM-DD
  kg         REAL NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL
);

CREATE TABLE phases (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL CHECK (type IN ('bulk', 'cut')),
  start_date TEXT NOT NULL,
  target_kg  REAL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL
);

CREATE TABLE measurements (
  id         TEXT PRIMARY KEY,
  date       TEXT NOT NULL,
  site       TEXT NOT NULL,
  cm         REAL NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL
);

CREATE TABLE formulas (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  ingredients TEXT NOT NULL,                       -- [{"name":"…","gramsPerServing":10}]
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  server_seq  INTEGER NOT NULL
);

-- Pull: WHERE server_seq > ?
CREATE INDEX exercises_seq     ON exercises (server_seq);
CREATE INDEX templates_seq     ON templates (server_seq);
CREATE INDEX template_days_seq ON template_days (server_seq);
CREATE INDEX sessions_seq      ON sessions (server_seq);
CREATE INDEX sets_seq          ON sets (server_seq);
CREATE INDEX bodyweight_seq    ON bodyweight (server_seq);
CREATE INDEX phases_seq        ON phases (server_seq);
CREATE INDEX measurements_seq  ON measurements (server_seq);
CREATE INDEX formulas_seq      ON formulas (server_seq);

-- Leesqueries
CREATE INDEX sets_exercise     ON sets (exercise_id);
CREATE INDEX sets_session      ON sets (session_id);
CREATE INDEX sessions_started  ON sessions (started_at);
CREATE INDEX bodyweight_date   ON bodyweight (date);
CREATE INDEX measurements_date ON measurements (date);
