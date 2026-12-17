-- Link between the portal and the Discord bot. The website makes these itself the first
-- time they are needed, so running this is optional. Safe to re-run:
--   npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0005_discord_bot.sql

-- Portal actions waiting for the bot to DM the person and log them in Discord.
CREATE TABLE IF NOT EXISTS discord_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- 'logged' or 'revoked'
  action_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  dm_sent INTEGER
);
CREATE INDEX IF NOT EXISTS idx_discord_events_waiting ON discord_events(delivered_at, created_at);

-- Which portal action belongs to which bot command, so nothing is recorded twice.
CREATE TABLE IF NOT EXISTS discord_links (
  external_id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
