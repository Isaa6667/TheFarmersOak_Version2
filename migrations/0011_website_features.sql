-- Public website features: guest reviews, gallery photos, booking requests and a rate limit for public forms.
-- The site also creates these by itself on first use (functions/_shared/site.js), so running this is optional.
-- Run: npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0011_website_features.sql

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, roblox_username TEXT, rating INTEGER NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', featured INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT);

CREATE INDEX IF NOT EXISTS reviews_status ON reviews(status, created_at);

CREATE TABLE IF NOT EXISTS gallery (
  id TEXT PRIMARY KEY, caption TEXT, image TEXT NOT NULL, mime TEXT NOT NULL, width INTEGER, height INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, topic TEXT, message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', staff_note TEXT, handled_by TEXT, handled_by_name TEXT,
  created_at TEXT NOT NULL, updated_at TEXT);

CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status, created_at);

CREATE TABLE IF NOT EXISTS site_rate (key TEXT NOT NULL, at TEXT NOT NULL);

CREATE INDEX IF NOT EXISTS site_rate_key ON site_rate(key, at);
