-- Shift rota, leave requests, staff documents and the game moderation log.
--   npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0007_rota_leave_documents.sql

CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  host_id TEXT,
  host_name TEXT,
  slots INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  created_by TEXT NOT NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS shifts_starts_at ON shifts (starts_at);

CREATE TABLE IF NOT EXISTS shift_signups (
  shift_id TEXT NOT NULL,
  roblox_user_id TEXT NOT NULL,
  username TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (shift_id, roblox_user_id)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id TEXT PRIMARY KEY,
  roblox_user_id TEXT NOT NULL,
  username TEXT,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  previous_status TEXT,
  applied_at TEXT,
  returned_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS leave_requests_user ON leave_requests (roblox_user_id);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS game_moderation (
  id TEXT PRIMARY KEY,
  roblox_user_id TEXT NOT NULL,
  username TEXT,
  action TEXT NOT NULL,
  duration_seconds INTEGER,
  reason TEXT,
  display_reason TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS game_moderation_user ON game_moderation (roblox_user_id);

INSERT OR IGNORE INTO documents (id, category, title, url, description, sort_order, created_at) VALUES
  ('doc-guidelines', 'Staff Handbook (all staff must read)', 'Staff Guidelines', 'https://docs.google.com/document/d/1aEIIeVlsQJBHim3j14cNxx3gIUQEjsj0ROIjj94-Iys', 'How we serve customers, take orders, deal with complaints and follow fire procedures, plus the greeting and service scripts.', 10, datetime('now')),
  ('doc-policies', 'Staff Handbook (all staff must read)', 'Staff Policies', 'https://docs.google.com/document/d/1AK8U0RDamJpousAkznkBXJnRkRs_1u3qYunRg6fK6E4', 'The rules every member of staff follows, including conduct, Discord use, activity, leave of absence, use of staff powers and confidentiality.', 20, datetime('now')),
  ('doc-shift-hosting', 'Staff Handbook (all staff must read)', 'Shift Hosting & Formats', 'https://docs.google.com/document/d/1bCyVNtiS58X3xV6fBOb73J6w5uwzIa3N5u6YQwlbP4w', 'What hosts need to do during a shift and the four approved announcement formats for the Shifts channel.', 30, datetime('now')),
  ('doc-disciplinary-procedure', 'Discipline & Moderation', 'Disciplinary Procedure', 'https://docs.google.com/document/d/1Sy5V_8KktnKQ3PlXAhJTi88NKST7PpcNeUcGMfSJe64', 'How disciplinary cases are handled, the levels of action from verbal warning to termination, and how to appeal.', 40, datetime('now')),
  ('doc-disciplinary-notice', 'Discipline & Moderation', 'Disciplinary Notice', 'https://docs.google.com/document/d/1E8L1FUyQZkkjv-HpFtm87UT8eHcI0U1DfZpxXuYH3Yk', 'The form Management fills in whenever formal disciplinary action is taken.', 50, datetime('now')),
  ('doc-game-moderation', 'Discipline & Moderation', 'Game Moderation Policy', 'https://docs.google.com/document/d/1ZCaF5KDaTKcZBzq_vQGT9tee32Wr4PHgHJTl9UY6asY', 'Who can moderate players, the steps from warning to game ban, how to deal with exploiters and how to log moderation actions.', 60, datetime('now')),
  ('doc-premises-licence', 'Premises Documents (roleplay)', 'Premises Licence', 'https://docs.google.com/document/d/1F54xUAMQONk21JuG_p-vxBy3R5aaBE88wTrRLRavJ9w', 'What the pub is licensed to do, its permitted hours and the conditions it must follow.', 70, datetime('now')),
  ('doc-food-hygiene', 'Premises Documents (roleplay)', 'Food Hygiene Rating Certificate', 'https://docs.google.com/document/d/17Ni20ThERHHejP1z2KAUW5UzkrvAIn6g8ayAhp6Sd2s', 'The pub''s food hygiene rating of 5 (Very Good).', 80, datetime('now')),
  ('doc-fire-risk', 'Premises Documents (roleplay)', 'Fire Risk Assessment', 'https://docs.google.com/document/d/1LcfLMbdfMLOsLaht8nFK91puefo-yPa6k0tiwDKoDoY', 'Fire hazards, safety measures and the evacuation procedure every member of staff must follow.', 90, datetime('now')),
  ('doc-insurance', 'Premises Documents (roleplay)', 'Public Liability Insurance', 'https://docs.google.com/document/d/1on4VHQgkibjIiuTjr-fb4jZOWI8tBLTUHNvZAOU91ao', 'What the pub''s insurance covers and how a claim is made.', 100, datetime('now')),
  ('doc-smotm', 'Recognition', 'Staff Member of the Month Certificate', 'https://docs.google.com/document/d/1rl-S1mQUztR9O-hF87nh3hFdlxuVoDVGbPX0ThzTQ2g', 'The certificate awarded each month to a member of staff who has gone above and beyond.', 110, datetime('now'));
