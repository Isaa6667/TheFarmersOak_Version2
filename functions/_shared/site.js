/*
 * Shared helpers for the public website features: guest reviews, the photo gallery, booking requests,
 * staff of the month and the live "in the pub now" counts.
 * The tables are made on first use, so nothing has to be run by hand (migrations/0011 has the same SQL).
 */
import { json } from "./session.js";

export const PLACE_ID = "122905746336727";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, roblox_username TEXT, rating INTEGER NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT)`,
  "CREATE INDEX IF NOT EXISTS reviews_status ON reviews(status, created_at)",
  `CREATE TABLE IF NOT EXISTS gallery (
    id TEXT PRIMARY KEY, caption TEXT, image TEXT NOT NULL, mime TEXT NOT NULL, width INTEGER, height INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, topic TEXT, message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', staff_note TEXT, handled_by TEXT, handled_by_name TEXT,
    created_at TEXT NOT NULL, updated_at TEXT)`,
  "CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status, created_at)",
  "CREATE TABLE IF NOT EXISTS site_rate (key TEXT NOT NULL, at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS site_rate_key ON site_rate(key, at)"
];

let ready = false;
export async function ensureSiteTables(env) {
  if (ready) return;
  await env.DB.batch(TABLES.map(sql => env.DB.prepare(sql)));
  ready = true;
}

export const reply = (body, status = 200, cacheSeconds = 0) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": cacheSeconds ? `public, max-age=${Math.min(cacheSeconds, 60)}, s-maxage=${cacheSeconds}` : "no-store"
  }
});

export const text = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
export const longText = (value, max) => String(value ?? "").replace(/\r\n?/g, "\n")
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

/** Refuses posts from other websites. */
export function foreignOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try { return new URL(origin).host !== new URL(request.url).host; } catch { return true; }
}

/** At most `limit` submissions of one kind a day from one connection. Only a hash of the address is kept. */
export async function overLimit(env, request, kind, limit) {
  const address = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${kind}:${address}:${env.SESSION_SECRET || ""}`));
  const key = btoa(String.fromCharCode(...new Uint8Array(digest))).slice(0, 32);
  const dayAgo = new Date(Date.now() - 86400000).toISOString();
  await env.DB.prepare("DELETE FROM site_rate WHERE at < ?").bind(dayAgo).run();
  const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM site_rate WHERE key = ? AND at >= ?").bind(key, dayAgo).first();
  if ((row?.count || 0) >= limit) return true;
  await env.DB.prepare("INSERT INTO site_rate (key, at) VALUES (?, ?)").bind(key, new Date().toISOString()).run();
  return false;
}

/** Management, or anyone in the Public Relations department (the same people who edit affiliates). */
export async function canEditWebsite(gate, env) {
  if (gate.canManage) return true;
  const profile = await env.DB.prepare(`SELECT d.name AS department_name FROM staff_profiles p
    LEFT JOIN departments d ON d.id = p.department_id WHERE p.roblox_user_id = ?`).bind(gate.actor.id).first();
  return String(profile?.department_name || "").trim().toLowerCase() === "public relations";
}

export { json };
