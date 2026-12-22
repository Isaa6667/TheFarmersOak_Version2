-- Store any number of named affiliate links, including custom labels.
-- Run: npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0010_affiliate_custom_links.sql

ALTER TABLE affiliates ADD COLUMN links_json TEXT;
