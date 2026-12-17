-- Staff directory, departments, management notes, HR actions and audit log.
-- Apply after 0001_staff_portal.sql:
--   npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0002_staff_directory.sql

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  color TEXT NOT NULL DEFAULT '#23422f',
  lead_user_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_profiles (
  roblox_user_id TEXT PRIMARY KEY,
  roblox_username TEXT NOT NULL,
  display_name TEXT,
  department_id TEXT,
  position TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  group_rank INTEGER,
  group_role TEXT,
  discord_username TEXT,
  discord_id TEXT,
  timezone TEXT,
  joined_at TEXT,
  bio TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  updated_by TEXT,
  last_synced_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_notes (
  id TEXT PRIMARY KEY,
  roblox_user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_actions (
  id TEXT PRIMARY KEY,
  roblox_user_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  details TEXT NOT NULL,
  effective_at TEXT,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT NOT NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  revoked_by TEXT,
  revoked_by_name TEXT,
  revoked_at TEXT,
  revoke_reason TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  target_id TEXT,
  summary TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_profiles_department ON staff_profiles(department_id);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_status ON staff_profiles(status);
CREATE INDEX IF NOT EXISTS idx_staff_notes_user ON staff_notes(roblox_user_id, pinned, created_at);
CREATE INDEX IF NOT EXISTS idx_staff_actions_user ON staff_actions(roblox_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_staff_actions_created ON staff_actions(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);

-- Starter departments; rename, recolour or delete them from the portal.
INSERT OR IGNORE INTO departments (id, name, description, color, sort_order, created_at) VALUES
  ('dept-management', 'Management', 'Runs the pub, sets policy and oversees every department.', '#4a3220', 0, '2026-12-17T00:00:00.000Z'),
  ('dept-front-of-house', 'Front of House', 'Greets guests, serves the bar and keeps the floor running.', '#23422f', 10, '2026-12-17T00:00:00.000Z'),
  ('dept-kitchen', 'Kitchen', 'Prepares food and keeps the kitchen stocked and tidy.', '#b08a3c', 20, '2026-12-17T00:00:00.000Z'),
  ('dept-hr', 'Human Resources', 'Handles recruitment, training, conduct and staff welfare.', '#557343', 30, '2026-12-17T00:00:00.000Z'),
  ('dept-events', 'Events', 'Plans and hosts events, quizzes and special nights.', '#8a4b2a', 40, '2026-12-17T00:00:00.000Z');
