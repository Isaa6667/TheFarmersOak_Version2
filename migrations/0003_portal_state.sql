-- Small key/value store for portal bookkeeping, e.g. when the Roblox group was last synced.
-- Apply after 0002:
--   npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0003_portal_state.sql

CREATE TABLE IF NOT EXISTS portal_state (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT
);

INSERT OR IGNORE INTO portal_state (key, value, updated_at) VALUES ('roblox_sync_started', '1970-01-01T00:00:00.000Z', NULL);
INSERT OR IGNORE INTO portal_state (key, value, updated_at) VALUES ('roblox_sync_result', NULL, NULL);
