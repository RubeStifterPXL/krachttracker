-- Authenticatie: passkeys (WebAuthn), sessies, eenmalige codes en rate-limiting.
-- Deze tabellen worden NIET gesynct en bevatten nooit leesbare geheimen:
-- sessietokens, registratie-grants en codes staan er alleen als SHA-256-hash in.

-- Eén rij. registration_open = 0: er kan geen enkele passkey bij, ook niet met een sessie.
-- registration_open = 1: een passkey toevoegen kan, maar ALLEEN met een ingelogde sessie
-- of met een eenmalige code. De registratie staat dus nooit open voor anonieme bezoekers.
CREATE TABLE auth_state (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  registration_open INTEGER NOT NULL
);
INSERT INTO auth_state (id, registration_open) VALUES (1, 1);

CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,   -- credential-id (base64url)
  public_key   TEXT NOT NULL,      -- COSE-sleutel (base64url)
  counter      INTEGER NOT NULL,
  transports   TEXT,               -- JSON-lijst
  device_type  TEXT,
  backed_up    INTEGER,
  name         TEXT NOT NULL,      -- bv. "gsm", "laptop"
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE auth_sessions (
  token_hash   TEXT PRIMARY KEY,   -- SHA-256 van het cookietoken
  passkey_id   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  refreshed_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
CREATE INDEX auth_sessions_passkey ON auth_sessions (passkey_id);

-- WebAuthn-challenges: eenmalig, kort geldig.
CREATE TABLE auth_challenges (
  challenge  TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  expires_at TEXT NOT NULL
);

-- Eenmalige codes om een passkey te mogen registreren zonder sessie.
-- source 'cli'    = `npm run reopen-registration` (eerste setup en noodpad);
-- source 'device' = aangemaakt op een ingelogd toestel voor een tweede toestel.
CREATE TABLE enroll_codes (
  code_hash   TEXT PRIMARY KEY,    -- SHA-256; de code zelf wordt nergens bewaard of gelogd
  source      TEXT NOT NULL CHECK (source IN ('cli', 'device')),
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT
);

-- Een ingewisselde code geeft dit toestel (via een cookie) recht op precies één registratie.
CREATE TABLE enroll_grants (
  token_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);

-- Vaste vensters: (sleutel, start van het venster in seconden) → aantal pogingen.
CREATE TABLE rate_limits (
  key          TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
