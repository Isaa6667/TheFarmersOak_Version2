import {
  guard, json, wrap, readJson, clean, cleanUserId, audit, nowIso, getSettings, hasRank
} from "../../_shared/staff.js";

/**
 * Shift rota.
 * GET    /api/staff/rota?from=ISO&to=ISO   shifts in that window (at most 6 weeks) with who has signed up
 * POST   /api/staff/rota                   create a shift; repeatWeeks copies it to the following weeks
 * PATCH  /api/staff/rota                   { id, ...fields } edit, or { id, signup: true|false } sign up / withdraw
 * DELETE /api/staff/rota?id=               delete a shift
 * Editing needs rank >= settings.rotaEditRank (management always can). Signing up is open to all staff
 * while settings.shiftSignups is on.
 */

const MAX_WINDOW = 43 * 86400000;
const MAX_LENGTH = 12 * 3600000;

function cleanTime(value) {
  const time = Date.parse(String(value || ""));
  return Number.isNaN(time) ? null : time;
}

async function shiftFields(env, data) {
  const title = clean(data.title, 80) || "Shift";
  const start = cleanTime(data.startsAt);
  const end = cleanTime(data.endsAt);
  if (start === null || end === null) return { error: "Give the shift a start and end time." };
  if (end <= start) return { error: "The shift must end after it starts." };
  if (end - start > MAX_LENGTH) return { error: "A shift can be at most 12 hours long." };

  let hostId = cleanUserId(data.hostId) || null;
  let hostName = null;
  if (hostId) {
    const host = await env.DB.prepare("SELECT roblox_username, display_name FROM staff_profiles WHERE roblox_user_id = ?").bind(hostId).first();
    if (!host) return { error: "The host must be in the staff directory." };
    hostName = host.display_name || host.roblox_username;
  }
  const slots = Math.min(Math.max(Math.round(Number(data.slots) || 0), 0), 50);
  const status = data.status === "cancelled" ? "cancelled" : "scheduled";
  return { title, start, end, hostId, hostName, slots, notes: clean(data.notes, 500, { multiline: true }) || null, status };
}

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const params = new URL(request.url).searchParams;
  const from = cleanTime(params.get("from")) ?? Date.now() - 86400000;
  let to = cleanTime(params.get("to")) ?? from + 7 * 86400000;
  if (to <= from) return json({ ok: false, error: "Invalid range" }, 400);
  if (to - from > MAX_WINDOW) to = from + MAX_WINDOW;

  const settings = await getSettings(env);
  const fromIso = new Date(from).toISOString();
  const toIso = new Date(to).toISOString();
  const [shifts, signups] = await Promise.all([
    env.DB.prepare("SELECT * FROM shifts WHERE starts_at < ? AND ends_at > ? ORDER BY starts_at").bind(toIso, fromIso).all(),
    env.DB.prepare(
      `SELECT s.shift_id, s.roblox_user_id, COALESCE(p.display_name, p.roblox_username, s.username) AS name
       FROM shift_signups s JOIN shifts sh ON sh.id = s.shift_id
       LEFT JOIN staff_profiles p ON p.roblox_user_id = s.roblox_user_id
       WHERE sh.starts_at < ? AND sh.ends_at > ? ORDER BY s.created_at`
    ).bind(toIso, fromIso).all()
  ]);

  const byShift = new Map();
  for (const row of signups.results || []) {
    if (!byShift.has(row.shift_id)) byShift.set(row.shift_id, []);
    byShift.get(row.shift_id).push({ userId: row.roblox_user_id, name: row.name });
  }
  return json({
    ok: true,
    canEdit: hasRank(gate, settings.rotaEditRank),
    signupsOpen: settings.shiftSignups,
    me: gate.actor.id,
    shifts: (shifts.results || []).map(shift => ({ ...shift, signups: byShift.get(shift.id) || [] }))
  });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const settings = await getSettings(env);
  if (!hasRank(gate, settings.rotaEditRank)) return json({ ok: false, error: "You cannot edit the rota." }, 403);

  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);
  const fields = await shiftFields(env, data);
  if (fields.error) return json({ ok: false, error: fields.error }, 400);

  const repeat = Math.min(Math.max(Math.round(Number(data.repeatWeeks) || 0), 0), 12);
  const now = nowIso();
  const ids = [];
  const statements = [];
  for (let week = 0; week <= repeat; week++) {
    const id = crypto.randomUUID();
    ids.push(id);
    const offset = week * 7 * 86400000;
    statements.push(env.DB.prepare(
      `INSERT INTO shifts (id, title, starts_at, ends_at, host_id, host_name, slots, notes, status, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?)`
    ).bind(id, fields.title, new Date(fields.start + offset).toISOString(), new Date(fields.end + offset).toISOString(),
      fields.hostId, fields.hostName, fields.slots, fields.notes, gate.actor.id, gate.actor.name, now));
  }
  await env.DB.batch(statements);
  await audit(env, gate.actor, "rota.created", fields.hostId,
    `Added ${repeat ? `${repeat + 1} weekly shifts` : "a shift"} "${fields.title}" starting ${new Date(fields.start).toISOString().slice(0, 16).replace("T", " ")} UTC`);
  return json({ ok: true, ids }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const shift = id && await env.DB.prepare("SELECT * FROM shifts WHERE id = ?").bind(id).first();
  if (!shift) return json({ ok: false, error: "Shift not found." }, 404);
  const settings = await getSettings(env);

  if ("signup" in data) {
    if (data.signup) {
      if (!settings.shiftSignups && !hasRank(gate, settings.rotaEditRank)) {
        return json({ ok: false, error: "Shift sign-ups are turned off." }, 403);
      }
      if (shift.status === "cancelled") return json({ ok: false, error: "This shift has been cancelled." }, 409);
      if (Date.parse(shift.ends_at) < Date.now()) return json({ ok: false, error: "This shift has already finished." }, 409);
      if (shift.slots) {
        const taken = await env.DB.prepare("SELECT COUNT(*) AS count FROM shift_signups WHERE shift_id = ?").bind(id).first();
        if (Number(taken?.count || 0) >= shift.slots) return json({ ok: false, error: "This shift is full." }, 409);
      }
      await env.DB.prepare("INSERT OR IGNORE INTO shift_signups (shift_id, roblox_user_id, username, created_at) VALUES (?, ?, ?, ?)")
        .bind(id, gate.actor.id, gate.actor.name, nowIso()).run();
    } else {
      await env.DB.prepare("DELETE FROM shift_signups WHERE shift_id = ? AND roblox_user_id = ?").bind(id, gate.actor.id).run();
    }
    return json({ ok: true });
  }

  if (!hasRank(gate, settings.rotaEditRank)) return json({ ok: false, error: "You cannot edit the rota." }, 403);

  if ("removeSignup" in data) {
    const userId = cleanUserId(data.removeSignup);
    await env.DB.prepare("DELETE FROM shift_signups WHERE shift_id = ? AND roblox_user_id = ?").bind(id, userId).run();
    await audit(env, gate.actor, "rota.signup_removed", userId, `Removed someone from the shift "${shift.title}"`);
    return json({ ok: true });
  }

  const fields = await shiftFields(env, {
    title: shift.title, startsAt: shift.starts_at, endsAt: shift.ends_at, hostId: shift.host_id,
    slots: shift.slots, notes: shift.notes, status: shift.status, ...data
  });
  if (fields.error) return json({ ok: false, error: fields.error }, 400);
  await env.DB.prepare(
    `UPDATE shifts SET title = ?, starts_at = ?, ends_at = ?, host_id = ?, host_name = ?, slots = ?, notes = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).bind(fields.title, new Date(fields.start).toISOString(), new Date(fields.end).toISOString(), fields.hostId, fields.hostName,
    fields.slots, fields.notes, fields.status, nowIso(), id).run();
  const what = fields.status !== shift.status ? (fields.status === "cancelled" ? "Cancelled" : "Reinstated") : "Edited";
  await audit(env, gate.actor, "rota.updated", fields.hostId, `${what} the shift "${fields.title}"`);
  return json({ ok: true });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const settings = await getSettings(env);
  if (!hasRank(gate, settings.rotaEditRank)) return json({ ok: false, error: "You cannot edit the rota." }, 403);
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const shift = id && await env.DB.prepare("SELECT title, starts_at FROM shifts WHERE id = ?").bind(id).first();
  if (!shift) return json({ ok: false, error: "Shift not found." }, 404);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM shift_signups WHERE shift_id = ?").bind(id),
    env.DB.prepare("DELETE FROM shifts WHERE id = ?").bind(id)
  ]);
  await audit(env, gate.actor, "rota.deleted", null, `Deleted the shift "${shift.title}" (${shift.starts_at.slice(0, 16).replace("T", " ")} UTC)`);
  return json({ ok: true });
});
