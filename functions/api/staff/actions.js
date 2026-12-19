import {
  guard, json, wrap, readJson, clean, cleanDate, cleanUserId, audit, nowIso, ACTION_TYPES,
  lookupGroupRole, GM_MAX_RANK, PUB_OPS_MIN_RANK, LANDLORD_MIN_RANK, hierarchyCheck
} from "../../_shared/staff.js";
import { revokeAction, queueDiscord, ensureDiscordTables } from "../../_shared/actions.js";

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
  if (userId === gate.actor.id) {
    return json({ ok: false, error: "You cannot perform staff actions on yourself." }, 403);
  }

  const profile = await env.DB.prepare("SELECT * FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  const [actorRole, targetRole] = await Promise.all([
    lookupGroupRole(gate.actor.id, env.ROBLOX_GROUP_ID || "972666931"),
    lookupGroupRole(userId, env.ROBLOX_GROUP_ID || "972666931")
  ]);
  const actorRank = Number(actorRole?.rank ?? gate.actor.rank ?? 0);
  const targetRank = Number(targetRole?.rank ?? profile.group_rank ?? 0);
  if (targetRank > actorRank) {
    return json({ ok: false, error: "You cannot perform staff actions on someone ranked above you." }, 403);
  }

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
  const needsApproval = actorRank < PUB_OPS_MIN_RANK && targetRank <= GM_MAX_RANK;
  const actionStatus = needsApproval ? "pending_approval" : "active";
  const statements = [env.DB.prepare(
    `INSERT INTO staff_actions (id, roblox_user_id, action_type, details, effective_at, expires_at, status,
      created_by, created_by_name, created_at, position, department_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, userId, type, details, effectiveAt, expiresAt, actionStatus,
    gate.actor.id, gate.actor.name, now, updates.position || null, updates.department_id || null)];

  const columns = Object.keys(updates);
  if (columns.length && !needsApproval) {
    statements.push(env.DB.prepare(
      `UPDATE staff_profiles SET ${columns.map(column => `${column} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE roblox_user_id = ?`
    ).bind(...columns.map(column => updates[column]), now, gate.actor.id, userId));
  }
  await env.DB.batch(statements);

  await audit(env, gate.actor, `action.${type}`, userId, `${definition.label} logged for ${profile.roblox_username}`);
  if (!needsApproval) await queueDiscord(env, "logged", id);
  return json({
    ok: true,
    id,
    profileChanges: needsApproval ? {} : updates,
    pendingApproval: needsApproval,
    approvalRequiredBy: needsApproval ? "Landlord" : null
  }, 201);
});

/** PATCH { id, status: "revoked"|"approved"|"rejected", reason } */
export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const requestedStatus = data?.status;
  if (!["revoked", "approved", "rejected"].includes(requestedStatus)) {
    return json({ ok: false, error: "Unsupported action status." }, 400);
  }

  const action = id && await env.DB.prepare("SELECT * FROM staff_actions WHERE id = ?").bind(id).first();
  if (!action) return json({ ok: false, error: "Action not found." }, 404);
  if (action.roblox_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot revoke actions on your own record." }, 403);
  }

  if (requestedStatus === "approved" || requestedStatus === "rejected") {
    const actorRole = await lookupGroupRole(gate.actor.id, env.ROBLOX_GROUP_ID || "972666931");
    const actorRank = Number(actorRole?.rank ?? gate.actor.rank ?? 0);
    if (actorRank < LANDLORD_MIN_RANK) {
      return json({ ok: false, error: "Only a Landlord can approve or reject this action." }, 403);
    }
    if (action.status !== "pending_approval") return json({ ok: false, error: "This action is not awaiting approval." }, 409);

    const now = nowIso();
    const reason = clean(data.reason, 500) || null;
    if (requestedStatus === "rejected") {
      await env.DB.prepare(
        "UPDATE staff_actions SET status = 'rejected', reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, review_reason = ? WHERE id = ?"
      ).bind(gate.actor.id, gate.actor.name, now, reason, id).run();
      await audit(env, gate.actor, "action.rejected", action.roblox_user_id, `Rejected ${ACTION_TYPES[action.action_type]?.label || action.action_type}${reason ? `: ${reason}` : ""}`);
      return json({ ok: true, status: "rejected" });
    }

    const definition = ACTION_TYPES[action.action_type];
    const updates = {};
    if (definition?.status) updates.status = definition.status;
    if (definition?.changesRole) {
      if (action.position) updates.position = action.position;
      if (action.department_id) updates.department_id = action.department_id;
    }
    const statements = [env.DB.prepare(
      "UPDATE staff_actions SET status = 'active', reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, review_reason = ? WHERE id = ?"
    ).bind(gate.actor.id, gate.actor.name, now, reason, id)];
    const columns = Object.keys(updates);
    if (columns.length) {
      statements.push(env.DB.prepare(
        `UPDATE staff_profiles SET ${columns.map(column => `${column} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE roblox_user_id = ?`
      ).bind(...columns.map(column => updates[column]), now, gate.actor.id, action.roblox_user_id));
    }
    await env.DB.batch(statements);
    await audit(env, gate.actor, "action.approved", action.roblox_user_id, `Approved ${definition?.label || action.action_type}${reason ? `: ${reason}` : ""}`);
    await queueDiscord(env, "logged", id);
    return json({ ok: true, status: "active", profileChanges: updates });
  }

  if (action.status === "pending_approval") {
    return json({ ok: false, error: "A pending action must be approved or rejected by a Landlord." }, 409);
  }
  if (action.status === "revoked") return json({ ok: true });

  const targetRole = await lookupGroupRole(action.roblox_user_id, env.ROBLOX_GROUP_ID || "972666931");
  if (Number(targetRole?.rank ?? 0) > Number(gate.actor.rank ?? 0)) {
    return json({ ok: false, error: "You cannot revoke actions for someone ranked above you." }, 403);
  }

  await revokeAction(env, gate.actor, action, clean(data.reason, 500) || null);
  await queueDiscord(env, "revoked", id);
  return json({ ok: true });
});

/**
 * DELETE /api/staff/actions?id=<id> — permanently removes a revoked or rejected action from a
 * member's record. Active actions must be revoked first, so nothing in force disappears by accident.
 * Only an audit log line (who deleted what, and when) is kept.
 */
export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const action = id && await env.DB.prepare(
    `SELECT a.*, p.roblox_username FROM staff_actions a
     LEFT JOIN staff_profiles p ON p.roblox_user_id = a.roblox_user_id WHERE a.id = ?`
  ).bind(id).first();
  if (!action) return json({ ok: false, error: "Action not found." }, 404);
  if (action.roblox_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot delete actions on your own record." }, 403);
  }
  if (action.status !== "revoked" && action.status !== "rejected") {
    return json({ ok: false, error: "Revoke this action before deleting it." }, 409);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, action.roblox_user_id);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  // Also drop anything still queued for the Discord bot, so it never posts about a deleted action.
  await ensureDiscordTables(env);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM staff_actions WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM discord_events WHERE action_id = ? AND delivered_at IS NULL").bind(id),
    env.DB.prepare("DELETE FROM discord_links WHERE action_id = ?").bind(id)
  ]);

  const label = (ACTION_TYPES[action.action_type]?.label || action.action_type).toLowerCase();
  const loggedOn = String(action.effective_at || action.created_at || "").slice(0, 10);
  await audit(env, gate.actor, "action.deleted", action.roblox_user_id,
    `Permanently deleted a ${action.status} ${label} from ${action.roblox_username || "a member"}'s record` +
    ` (logged by ${action.created_by_name || "unknown"}${loggedOn ? ` on ${loggedOn}` : ""})`);
  return json({ ok: true });
});
