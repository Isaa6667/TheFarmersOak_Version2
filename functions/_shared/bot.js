import { json } from "./staff.js";

const digest = text => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

/** Checks the bot's shared key (PORTAL_BOT_KEY). Returns a response to send back, or null if it's the bot. */
export async function refuseUnlessBot(request, env) {
  const key = env.PORTAL_BOT_KEY || "";
  if (key.length < 32) return json({ ok: false, error: "PORTAL_BOT_KEY is not set (32 characters or more)." }, 503);
  if (!env.DB) return json({ ok: false, error: "Staff storage is not configured." }, 503);
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const [a, b] = (await Promise.all([digest(given), digest(key)])).map(buffer => new Uint8Array(buffer));
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i] ^ b[i];
  return different ? json({ ok: false, error: "Wrong bot key." }, 401) : null;
}
