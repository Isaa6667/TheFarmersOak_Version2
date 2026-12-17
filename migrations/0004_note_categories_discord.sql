-- Note categories (general, disciplinary, performance, commendation, follow_up) and Bloxlink bookkeeping.
-- Run ONCE after 0003 (ALTER TABLE cannot be re-run; a second run fails with "duplicate column", which is harmless):
--   npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0004_note_categories_discord.sql

ALTER TABLE staff_notes ADD COLUMN category TEXT NOT NULL DEFAULT 'general';
ALTER TABLE staff_profiles ADD COLUMN discord_source TEXT;
ALTER TABLE staff_profiles ADD COLUMN discord_checked_at TEXT;

CREATE INDEX IF NOT EXISTS idx_staff_notes_category ON staff_notes(roblox_user_id, category);
