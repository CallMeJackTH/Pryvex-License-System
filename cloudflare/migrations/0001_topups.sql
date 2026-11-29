-- Cloudflare D1 schema for the Pryvex Discord Worker.
-- The bound D1 database was verified empty before this migration.
CREATE TABLE IF NOT EXISTS topups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  gift_hash TEXT NOT NULL UNIQUE,
  amount_satang INTEGER NOT NULL DEFAULT 0 CHECK (amount_satang >= 0),
  credited INTEGER NOT NULL DEFAULT 0 CHECK (credited IN (0, 1, 2, 3)),
  claim_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_topups_user_id ON topups(user_id);
CREATE INDEX IF NOT EXISTS idx_topups_credited ON topups(credited);
CREATE UNIQUE INDEX IF NOT EXISTS idx_topups_claim_token ON topups(claim_token);
