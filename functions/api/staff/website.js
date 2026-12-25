import { guard, json, wrap, readJson, clean, cleanUserId, audit, nowIso } from "../../_shared/staff.js";
import { ensureSiteTables, canEditWebsite } from "../../_shared/site.js";

/**
 * Staff portal: the public website's reviews, gallery, staff of the month and booking requests.
 * GET  /api/staff/website   everything this person may manage.
 * POST /api/staff/website   { kind, action, ... }
 * Reviews, gallery and staff of the month: management or Public Relations. Bookings hold guests'
 * email addresses, so they are management only.
 */
const REVIEW_STATUSES = ["pending", "approved", "hidden"];
const BOOKING_STATUSES = ["new", "confirmed", "declined", "done"];
const MAX_IMAGE_BYTES = 900000;

async function rights(gate, env) {
  return { website: await canEditWebsite(gate, env), bookings: gate.canManage };
}

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  await ensureSiteTables(env);
  const can = await rights(gate, env);
  if (!can.website && !can.bookings) return json({ ok: true, can });

  const [reviews, photos, spotlight, bookings] = await Promise.all([
    can.website ? env.DB.prepare("SELECT * FROM reviews ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 300").all() : null,
    can.website ? env.DB.prepare("SELECT id, caption, width, height, sort_order, created_at FROM gallery ORDER BY sort_order, created_at DESC").all() : null,
    can.website ? env.DB.prepare("SELECT value FROM portal_state WHERE key = 'staff_of_month'").first() : null,
    can.bookings ? env.DB.prepare("SELECT * FROM bookings ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, created_at DESC LIMIT 300").all() : null
  ]);
  let current = null;
  try { current = spotlight?.value ? JSON.parse(spotlight.value) : null; } catch { current = null; }
  return json({
    ok: true, can,
    reviews: reviews?.results || [],
    photos: (photos?.results || []).map(photo => ({ ...photo, url: `/api/gallery?image=${encodeURIComponent(photo.id)}` })),
    spotlight: current,
    bookings: bookings?.results || []
  });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  await ensureSiteTables(env);
  const can = await rights(gate, env);
  const data = await readJson(request);
  const kind = String(data?.kind || "");
  const action = String(data?.action || "");
  const id = clean(data?.id, 64);
  const denied = () => json({ ok: false, error: kind === "booking" ? "Management access is required." : "Management or Public Relations access is required." }, 403);
  const now = nowIso();

  if (kind === "booking") {
    if (!can.bookings) return denied();
    const booking = await env.DB.prepare("SELECT name, topic FROM bookings WHERE id = ?").bind(id).first();
    if (!booking) return json({ ok: false, error: "Booking not found." }, 404);
    if (action === "delete") {
      await env.DB.prepare("DELETE FROM bookings WHERE id = ?").bind(id).run();
      await audit(env, gate.actor, "booking.delete", null, `Deleted a ${booking.topic || "booking"} request from ${booking.name}`);
      return json({ ok: true });
    }
    const status = String(data.status || "");
    if (!BOOKING_STATUSES.includes(status)) return json({ ok: false, error: "Choose a status." }, 400);
    await env.DB.prepare("UPDATE bookings SET status = ?, staff_note = ?, handled_by = ?, handled_by_name = ?, updated_at = ? WHERE id = ?")
      .bind(status, clean(data.note, 500, { multiline: true }) || null, gate.actor.id, gate.actor.name, now, id).run();
    await audit(env, gate.actor, "booking.update", null, `Marked ${booking.topic || "a booking"} from ${booking.name} as ${status}`);
    return json({ ok: true });
  }

  if (!can.website) return denied();

  if (kind === "review") {
    const review = await env.DB.prepare("SELECT name FROM reviews WHERE id = ?").bind(id).first();
    if (!review) return json({ ok: false, error: "Review not found." }, 404);
    if (action === "delete") {
      await env.DB.prepare("DELETE FROM reviews WHERE id = ?").bind(id).run();
      await audit(env, gate.actor, "review.delete", null, `Deleted a review from ${review.name}`);
      return json({ ok: true });
    }
    const status = String(data.status || "");
    if (!REVIEW_STATUSES.includes(status)) return json({ ok: false, error: "Choose a status." }, 400);
    await env.DB.prepare("UPDATE reviews SET status = ?, featured = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?")
      .bind(status, data.featured && status === "approved" ? 1 : 0, gate.actor.name, now, id).run();
    await audit(env, gate.actor, "review.update", null, `${status === "approved" ? "Approved" : status === "hidden" ? "Hid" : "Reopened"} a review from ${review.name}${data.featured && status === "approved" ? " (featured)" : ""}`);
    return json({ ok: true });
  }

  if (kind === "photo") {
    if (action === "add") {
      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data.image || ""));
      if (!match) return json({ ok: false, error: "Choose a JPEG, PNG or WebP image." }, 400);
      if (match[2].length * .75 > MAX_IMAGE_BYTES) return json({ ok: false, error: "That image is too large." }, 400);
      const order = await env.DB.prepare("SELECT COALESCE(MIN(sort_order), 0) - 1 AS next FROM gallery").first();
      await env.DB.prepare(`INSERT INTO gallery (id, caption, image, mime, width, height, sort_order, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), clean(data.caption, 120) || null, match[2], match[1],
        Math.round(Number(data.width)) || null, Math.round(Number(data.height)) || null, order?.next ?? 0, gate.actor.name, now).run();
      await audit(env, gate.actor, "gallery.add", null, `Added a gallery photo${data.caption ? `: ${clean(data.caption, 120)}` : ""}`);
      return json({ ok: true });
    }
    const photo = await env.DB.prepare("SELECT caption FROM gallery WHERE id = ?").bind(id).first();
    if (!photo) return json({ ok: false, error: "Photo not found." }, 404);
    if (action === "delete") {
      await env.DB.prepare("DELETE FROM gallery WHERE id = ?").bind(id).run();
      await audit(env, gate.actor, "gallery.delete", null, `Removed a gallery photo${photo.caption ? `: ${photo.caption}` : ""}`);
      return json({ ok: true });
    }
    if (action === "update") {
      await env.DB.prepare("UPDATE gallery SET caption = ?, sort_order = ? WHERE id = ?")
        .bind(clean(data.caption, 120) || null, Math.round(Number(data.sortOrder)) || 0, id).run();
      return json({ ok: true });
    }
  }

  if (kind === "spotlight") {
    if (action === "clear") {
      await env.DB.prepare("DELETE FROM portal_state WHERE key = 'staff_of_month'").run();
      await audit(env, gate.actor, "spotlight.clear", null, "Removed the staff member of the month");
      return json({ ok: true });
    }
    const userId = cleanUserId(data.userId);
    const member = userId && await env.DB.prepare("SELECT COALESCE(display_name, roblox_username) AS name, group_role FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
    if (!member) return json({ ok: false, error: "Choose a staff member." }, 400);
    const month = /^\d{4}-\d{2}$/.test(String(data.month)) ? String(data.month) : now.slice(0, 7);
    const value = { userId, name: member.name, role: member.group_role || "", month, reason: clean(data.reason, 400, { multiline: true }), setBy: gate.actor.name, setAt: now };
    await env.DB.prepare(`INSERT INTO portal_state (key, value, updated_at) VALUES ('staff_of_month', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(JSON.stringify(value), now).run();
    await audit(env, gate.actor, "spotlight.set", userId, `Made ${member.name} staff member of the month`);
    return json({ ok: true });
  }

  return json({ ok: false, error: "Unknown request." }, 400);
});
