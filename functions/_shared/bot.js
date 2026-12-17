import { json } from "./staff.js";
import { ensureDiscordTables } from "./actions.js";

const bytes = text => new TextEncoder().encode(text);
const digest = text => crypto.subtle.digest("SHA-256", bytes(text));

/**
 * The key the bot signs in with: PORTAL_BOT_KEY if it's set, otherwise worked out from ROBLOX_API_KEY, which the
 * website and the bot already share. It's one-way, so the Roblox key is never sent. portal.py does the same sum.
 */
export async function botKey(env) {
  const own = (env.PORTAL_BOT_KEY || "").trim();
  if (own) return own.length >= 32 ? own : "";
  const shared = (env.ROBLOX_API_KEY || "").trim();
  if (shared.length < 32) return "";
  const secret = await crypto.subtle.importKey("raw", bytes(shared), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("HMAC", secret, bytes("farmers-oak-portal-bot-v1")));
  return [...signed].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Checks the request is from the bot. Returns a response to send back, or null if it is. */
export async function refuseUnlessBot(request, env) {
  const key = await botKey(env);
  if (!key) return json({ ok: false, error: "Set ROBLOX_API_KEY or PORTAL_BOT_KEY (32 characters or more)." }, 503);
  if (!env.DB) return json({ ok: false, error: "Staff storage is not configured." }, 503);
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const [a, b] = (await Promise.all([digest(given), digest(key)])).map(buffer => new Uint8Array(buffer));
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i] ^ b[i];
  if (different) return json({ ok: false, error: "Wrong bot key." }, 401);
  await ensureDiscordTables(env);
  return null;
}
