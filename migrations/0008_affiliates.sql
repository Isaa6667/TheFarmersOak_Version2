-- Public affiliates shown on affiliates.html and editable by Management or Public Relations staff.
-- Run: npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0008_affiliates.sql

CREATE TABLE IF NOT EXISTS affiliates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS affiliates_sort ON affiliates(sort_order, name);
