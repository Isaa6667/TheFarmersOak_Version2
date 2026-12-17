CREATE TABLE IF NOT EXISTS staff (
  roblox_user_id TEXT PRIMARY KEY,
  roblox_username TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  roblox_username TEXT NOT NULL,
  discord_username TEXT NOT NULL,
  discord_id TEXT,
  role TEXT NOT NULL,
  experience TEXT NOT NULL,
  motivation TEXT NOT NULL,
  availability TEXT NOT NULL,
  application_type TEXT NOT NULL DEFAULT 'trainee',
  timezone TEXT,
  activity_score INTEGER,
  age_confirmed TEXT,
  answers TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS hr_records (
  id TEXT PRIMARY KEY,
  roblox_user_id TEXT NOT NULL,
  record_type TEXT NOT NULL,
  details TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status, created_at);
CREATE INDEX IF NOT EXISTS idx_hr_records_user ON hr_records(roblox_user_id, created_at);
