-- Add richer affiliate images and community links.
-- Run: npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0009_affiliate_links.sql

ALTER TABLE affiliates ADD COLUMN banner_url TEXT;
ALTER TABLE affiliates ADD COLUMN discord_url TEXT;
ALTER TABLE affiliates ADD COLUMN roblox_url TEXT;
ALTER TABLE affiliates ADD COLUMN tiktok_url TEXT;
