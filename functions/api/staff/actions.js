import {
  guard, json, wrap, readJson, clean, cleanDate, cleanUserId, audit, nowIso, ACTION_TYPES
} from "../../_shared/staff.js";

/** GET /api/staff/actions?limit=10 — the most recent actions across all staff, for the overview feed. */
export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 10, 1), 100);
  const rows = await env.DB.prepare(
    `SELECT a.*, p.roblox_username, p.display_name FROM staff_actions a
     LEFT JOIN staff_profiles p ON p.roblox_user_id = a.roblox_user_id
     ORDER BY a.created_at DESC LIMIT ?`
  ).bind(limit).all();
  return json({ ok: true, actions: rows.results || [] });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const userId = cleanUserId(data?.userId);
  const type = String(data?.type || "");
  const definition = ACTION_TYPES[type];
  const details = clean(data?.details, 2000, { multiline: true });
  if (!userId || !definition) return json({ ok: false, error: "Choose an action type." }, 400);
  if (details.length < 3) return json({ ok: false, error: "Add a short reason or description." }, 400);
  if (userId === gate.actor.id && definition.discipline) {
    return json({ ok: false, error: "You cannot log disciplinary actions against yourself." }, 403);
  }

  const profile = await env.DB.prepare("SELECT * FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  const today = nowIso().slice(0, 10);
  const effectiveAt = cleanDate(data.effectiveAt) || today;
  const expiresAt = cleanDate(data.expiresAt);
  if (expiresAt && expiresAt < effectiveAt) return json({ ok: false, error: "The end date must be after the start date." }, 400);

  const updates = {};
  if (definition.status) updates.status = definition.status;
  if (definition.changesRole) {
    const position = clean(data.position, 60);
    if (position) updates.position = position;
    if ("departmentId" in data && data.departmentId !== "") {
      const departmentId = clean(data.departmentId, 64);
      const exists = await env.DB.prepare("SELECT id FROM departments WHERE id = ?").bind(departmentId).first();
      if (!exists) return json({ ok: false, error: "Unknown department." }, 400);
      updates.department_id = departmentId;
    }
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  const statements = [env.DB.prepare(
    `INSERT INTO staff_actions (id, roblox_user_id, action_type, details, effective_at, expires_at, status,
      created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).bind(id, userId, type, details, effectiveAt, expiresAt, gate.actor.id, gate.actor.name, now)];

  const columns = Object.keys(updates);
  if (columns.length) {
    statements.push(env.DB.prepare(
      `UPDATE staff_profiles SET ${columns.map(column => `${column} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE roblox_user_id = ?`
    ).bind(...columns.map(column => updates[column]), now, gate.actor.id, userId));
  }
  await env.DB.batch(statements);

  await audit(env, gate.actor, `action.${type}`, userId, `${definition.label} logged for ${profile.roblox_username}`);
  return json({ ok: true, id, profileChanges: updates }, 201);
});

/** PATCH { id, status: "revoked", reason } — revokes an action. Revoking leave or a suspension restores "active". */
export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  if (data?.status !== "revoked") return json({ ok: false, error: "Only revoking is supported." }, 400);

  const action = id && await env.DB.prepare("SELECT * FROM staff_actions WHERE id = ?").bind(id).first();
  if (!action) return json({ ok: false, error: "Action not found." }, 404);
  if (action.status === "revoked") return json({ ok: true });

  const now = nowIso();
  const reason = clean(data.reason, 500) || null;
  const statements = [env.DB.prepare(
    "UPDATE staff_actions SET status = 'revoked', revoked_by = ?, revoked_by_name = ?, revoked_at = ?, revoke_reason = ? WHERE id = ?"
  ).bind(gate.actor.id, gate.actor.name, now, reason, id)];

  const appliedStatus = ACTION_TYPES[action.action_type]?.status;
  if (appliedStatus && appliedStatus !== "active") {
    statements.push(env.DB.prepare(
      "UPDATE staff_profiles SET status = 'active', updated_at = ?, updated_by = ? WHERE roblox_user_id = ? AND status = ?"
    ).bind(now, gate.actor.id, action.roblox_user_id, appliedStatus));
  }
  await env.DB.batch(statements);

  const label = ACTION_TYPES[action.action_type]?.label || action.action_type;
  await audit(env, gate.actor, "action.revoked", action.roblox_user_id, `Revoked ${label.toLowerCase()}${reason ? `: ${reason}` : ""}`);
  return json({ ok: true });
});
