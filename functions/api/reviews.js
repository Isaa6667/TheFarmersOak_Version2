import { ensureSiteTables, reply, text, longText, foreignOrigin, overLimit } from "../_shared/site.js";

/**
 * GET  /api/reviews  approved guest reviews, featured first.
 * POST /api/reviews  { name, robloxUsername?, rating, body, website }  a new review, waiting for staff approval.
 */
export async function onRequestGet({ env }) {
  if (!env.DB) return reply({ ok: true, reviews: [], average: null, count: 0 });
  await ensureSiteTables(env);
  const [rows, stats] = await Promise.all([
    env.DB.prepare(`SELECT id, name, roblox_username, rating, body, featured, created_at FROM reviews
      WHERE status = 'approved' ORDER BY featured DESC, created_at DESC LIMIT 60`).all(),
    env.DB.prepare("SELECT COUNT(*) AS count, AVG(rating) AS average FROM reviews WHERE status = 'approved'").first()
  ]);
  return reply({
    ok: true,
    reviews: rows.results || [],
    count: stats?.count || 0,
    average: stats?.count ? Math.round(stats.average * 10) / 10 : null
  }, 200, 120);
}

export async function onRequestPost({ request, env }) {
  if (foreignOrigin(request)) return reply({ ok: false, error: "Invalid request." }, 403);
  if (!env.DB) return reply({ ok: false, error: "Reviews are not available right now." }, 503);
  let data;
  try { data = await request.json(); } catch { return reply({ ok: false, error: "Invalid request." }, 400); }
  if (data.website) return reply({ ok: true }); // honeypot: only bots fill this in

  const name = text(data.name, 40);
  const robloxUsername = text(data.robloxUsername, 20).replace(/^@/, "");
  const rating = Math.round(Number(data.rating));
  const body = longText(data.body, 800);
  if (!name) return reply({ ok: false, error: "Please add your name." }, 400);
  if (!(rating >= 1 && rating <= 5)) return reply({ ok: false, error: "Please choose a star rating." }, 400);
  if (body.length < 10) return reply({ ok: false, error: "Please write a little more about your visit." }, 400);
  if (robloxUsername && !/^[A-Za-z0-9_]{3,20}$/.test(robloxUsername)) return reply({ ok: false, error: "That Roblox username does not look right." }, 400);

  await ensureSiteTables(env);
  if (await overLimit(env, request, "review", 3)) return reply({ ok: false, error: "Thanks! You have already sent a few reviews today." }, 429);
  await env.DB.prepare(`INSERT INTO reviews (id, name, roblox_username, rating, body, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)`).bind(crypto.randomUUID(), name, robloxUsername || null, rating, body, new Date().toISOString()).run();
  return reply({ ok: true });
}
