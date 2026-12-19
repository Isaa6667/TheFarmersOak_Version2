import {
  guard, json, wrap, readJson, clean, cleanDate, audit, nowIso, getSettings, applyLeave, hierarchyCheck, ukToday
} from "../../_shared/staff.js";

/**
 * Leave requests.
 * GET   /api/staff/leave            your requests; management also gets everyone's (scope=all)
 * POST  /api/staff/leave            { startsOn, endsOn, reason }  ask for leave
 * PATCH /api/staff/leave            { id, status: approved|denied, note }  management review
 *                                   { id, status: cancelled }             withdraw your own request
 * Approved leave sets the member's status to "loa" from its first day and back afterwards (applyLeave).
 */

const SELECT = `SELECT l.*, COALESCE(p.display_name, p.roblox_username, l.username) AS name, p.status AS profile_status,
  p.group_role FROM leave_requests l LEFT JOIN staff_profiles p ON p.roblox_user_id = l.roblox_user_id`;

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  await applyLeave(env).catch(error => console.error("applyLeave failed", String(error)));
  const settings = await getSettings(env);
  const [mine, all] = await Promise.all([
    env.DB.prepare(`${SELECT} WHERE l.roblox_user_id = ? ORDER BY l.starts_on DESC LIMIT 50`).bind(gate.actor.id).all(),
    gate.canManage
      ? env.DB.prepare(`${SELECT} ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.starts_on DESC LIMIT 200`).all()
      : Promise.resolve({ results: [] })
  ]);
  return json({
    ok: true,
    today: ukToday(),
    maxDays: settings.leaveMaxDays,
    canManage: gate.canManage,
    me: gate.actor.id,
    mine: mine.results || [],
    all: all.results || []
  });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const startsOn = cleanDate(data?.startsOn);
  const endsOn = cleanDate(data?.endsOn);
  const reason = clean(data?.reason, 1000, { multiline: true });
  if (!startsOn || !endsOn) return json({ ok: false, error: "Choose the first and last day of your leave." }, 400);
  if (endsOn < startsOn) return json({ ok: false, error: "The last day must be on or after the first day." }, 400);
  if (startsOn < ukToday()) return json({ ok: false, error: "Leave cannot start in the past." }, 400);
  if (reason.length < 3) return json({ ok: false, error: "Give a short reason." }, 400);

  const settings = await getSettings(env);
  const days = Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / 86400000) + 1;
  if (days > settings.leaveMaxDays) {
    return json({ ok: false, error: `Leave can be at most ${settings.leaveMaxDays} days. Speak to management about longer leave.` }, 400);
  }
  const overlap = await env.DB.prepare(
    "SELECT 1 FROM leave_requests WHERE roblox_user_id = ? AND status IN ('pending', 'approved') AND starts_on <= ? AND ends_on >= ? LIMIT 1"
  ).bind(gate.actor.id, endsOn, startsOn).first();
  if (overlap) return json({ ok: false, error: "You already have leave requested for some of those days." }, 409);

  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO leave_requests (id, roblox_user_id, username, starts_on, ends_on, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)"
  ).bind(id, gate.actor.id, gate.actor.name, startsOn, endsOn, reason, nowIso()).run();
  await audit(env, gate.actor, "leave.requested", gate.actor.id, `Requested leave from ${startsOn} to ${endsOn} (${days} day${days === 1 ? "" : "s"})`);
  return json({ ok: true, id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const leave = id && await env.DB.prepare("SELECT * FROM leave_requests WHERE id = ?").bind(id).first();
  if (!leave) return json({ ok: false, error: "Leave request not found." }, 404);
  const status = String(data.status || "");
  const now = nowIso();

  if (status === "cancelled") {
    if (leave.roblox_user_id !== gate.actor.id && !gate.canManage) {
      return json({ ok: false, error: "You can only cancel your own leave." }, 403);
    }
    if (!["pending", "approved"].includes(leave.status)) return json({ ok: false, error: "This request is already closed." }, 409);
    const statements = [env.DB.prepare("UPDATE leave_requests SET status = 'cancelled', returned_at = COALESCE(returned_at, ?) WHERE id = ?").bind(now, id)];
    // Leave already in effect: give them their status back straight away.
    if (leave.applied_at && !leave.returned_at) {
      const back = ["active", "inactive"].includes(leave.previous_status) ? leave.previous_status : "active";
      statements.push(env.DB.prepare("UPDATE staff_profiles SET status = ?, updated_at = ? WHERE roblox_user_id = ? AND status = 'loa'")
        .bind(back, now, leave.roblox_user_id));
    }
    await env.DB.batch(statements);
    await audit(env, gate.actor, "leave.cancelled", leave.roblox_user_id, `Cancelled leave from ${leave.starts_on} to ${leave.ends_on}`);
    return json({ ok: true });
  }

  if (!["approved", "denied"].includes(status)) return json({ ok: false, error: "Invalid status." }, 400);
  if (!gate.canManage) return json({ ok: false, error: "Management access is required for this." }, 403);
  if (leave.roblox_user_id === gate.actor.id) return json({ ok: false, error: "Someone else has to review your own leave." }, 403);
  if (leave.status !== "pending") return json({ ok: false, error: "This request has already been reviewed." }, 409);
  const hierarchy = await hierarchyCheck(env, gate.actor, leave.roblox_user_id);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  await env.DB.prepare(
    "UPDATE leave_requests SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, review_note = ? WHERE id = ?"
  ).bind(status, gate.actor.id, gate.actor.name, now, clean(data.note, 500, { multiline: true }) || null, id).run();
  if (status === "approved") await applyLeave(env).catch(error => console.error("applyLeave failed", String(error)));
  await audit(env, gate.actor, `leave.${status}`, leave.roblox_user_id,
    `${status === "approved" ? "Approved" : "Denied"} ${leave.username || "a member"}'s leave from ${leave.starts_on} to ${leave.ends_on}`);
  return json({ ok: true });
});
