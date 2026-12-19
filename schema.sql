-- Datenbankschema für die Wichtel-App (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS rounds (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  max_slips       INTEGER NOT NULL,
  admin_hash      TEXT NOT NULL,          -- SHA-256 des geheimen Admin-Codes
  status          TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'done'
  created_at      INTEGER NOT NULL,
  distributed_at  INTEGER
);

CREATE TABLE IF NOT EXISTS people (
  id          TEXT PRIMARY KEY,
  round_id    TEXT NOT NULL REFERENCES rounds(id),
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL,              -- SHA-256 des persönlichen Codes
  submitted   INTEGER NOT NULL DEFAULT 0,
  joined_at   INTEGER NOT NULL,
  updated_at  INTEGER
);
CREATE INDEX IF NOT EXISTS people_round ON people(round_id);

CREATE TABLE IF NOT EXISTS slips (
  id         TEXT PRIMARY KEY,
  round_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL,
  position   INTEGER NOT NULL,
  text       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS slips_author ON slips(author_id);

-- Bei der Verteilung wird der Zetteltext mitkopiert, damit spätere
-- Änderungen die Zuteilung nicht beeinflussen.
CREATE TABLE IF NOT EXISTS assignments (
  slip_id       TEXT PRIMARY KEY,
  round_id      TEXT NOT NULL,
  author_id     TEXT NOT NULL,
  recipient_id  TEXT NOT NULL,
  text          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assignments_round ON assignments(round_id);
CREATE INDEX IF NOT EXISTS assignments_recipient ON assignments(recipient_id);
