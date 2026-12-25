import { ensureSiteTables, reply, text, longText, foreignOrigin, overLimit } from "../_shared/site.js";

/**
 * POST /api/bookings  { name, email, phone?, topic, message, website }
 * A copy of each contact form message, so staff can confirm or decline bookings in the portal.
 * The form still emails the pub as before; this only adds the copy.
 */
export async function onRequestPost({ request, env }) {
  if (foreignOrigin(request)) return reply({ ok: false }, 403);
  if (!env.DB) return reply({ ok: false }, 503);
  let data;
  try { data = await request.json(); } catch { return reply({ ok: false }, 400); }
  if (data.website || data.botcheck) return reply({ ok: true });

  const name = text(data.name, 100);
  const email = text(data.email, 200);
  const message = longText(data.message, 3000);
  if (!name || message.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ ok: false }, 400);

  await ensureSiteTables(env);
  if (await overLimit(env, request, "booking", 10)) return reply({ ok: false }, 429);
  await env.DB.prepare(`INSERT INTO bookings (id, name, email, phone, topic, message, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'new', ?)`).bind(crypto.randomUUID(), name, email, text(data.phone, 40) || null,
    text(data.topic, 60) || "General enquiry", message, new Date().toISOString()).run();
  return reply({ ok: true });
}
