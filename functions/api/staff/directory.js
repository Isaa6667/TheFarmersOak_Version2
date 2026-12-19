import {
  guard, json, wrap, readJson, clean, cleanDate, cleanUserId, audit, nowIso,
  STATUSES, MEMBER_SELECT, presentMember, findRobloxUser, lookupGroupRole,
  bloxlinkConfigured, bloxlinkDiscord, saveDiscordStatement, hierarchyCheck, applyLeave
} from "../../_shared/staff.js";
import { claimSync, syncDirectory, lastSyncResult, AUTO_SYNC_MINUTES } from "../../_shared/sync.js";

// Editable profile fields: request key -> [column, sanitiser]
const FIELDS = {
  displayName: ["display_name", value => clean(value, 50) || null],
  departmentId: ["department_id", value => clean(value, 64) || null],
  position: ["position", value => clean(value, 60) || null],
  status: ["status", value => STATUSES.includes(value) ? value : undefined],
  discordUsername: ["discord_username", value => clean(value, 50) || null],
  discordId: ["discord_id", value => String(value || "").replace(/\D/g, "").slice(0, 20) || null],
  timezone: ["timezone", value => clean(value, 50) || null],
  joinedAt: ["joined_at", value => cleanDate(value)],
  bio: ["bio", value => clean(value, 1000, { multiline: true }) || null]
};

function collectFields(data) {
  const updates = {};
  for (const [key, [column, sanitise]] of Object.entries(FIELDS)) {
    if (!(key in data)) continue;
    const value = sanitise(data[key]);
    if (value !== undefined) updates[column] = value;
  }
  return updates;
}

async function departmentExists(env, id) {
  if (!id) return true;
  return Boolean(await env.DB.prepare("SELECT id FROM departments WHERE id = ?").bind(id).first());
}

export const onRequestGet = wrap(async ({ request, env, waitUntil }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;

  // Keep the directory in step with Roblox without anyone pressing a button: when the last sync
  // is over AUTO_SYNC_MINUTES old, sync now. The first ever sync runs inline so the directory
  // is not empty; later ones run in the background and the page re-fetches when told to.
  let syncStarted = false;
  if (env.ROBLOX_API_KEY && await claimSync(env).catch(() => false)) {
    syncStarted = true;
    const empty = !(await env.DB.prepare("SELECT 1 FROM staff_profiles LIMIT 1").first());
    if (empty) { await syncDirectory(env); syncStarted = false; }
    else waitUntil(syncDirectory(env).catch(error => console.error("Background sync failed", String(error))));
  }
  const last = await lastSyncResult(env).catch(() => null);
  await applyLeave(env).catch(error => console.error("applyLeave failed", String(error)));

  const where = gate.canManage ? "" : " WHERE p.status != 'terminated'";
  const [members, departments] = await Promise.all([
    env.DB.prepare(`${MEMBER_SELECT}${where} ORDER BY COALESCE(p.group_rank, 0) DESC, LOWER(COALESCE(p.display_name, p.roblox_username))`).all(),
    env.DB.prepare("SELECT * FROM departments ORDER BY sort_order, name").all()
  ]);

  return json({
    ok: true,
    canManage: gate.canManage,
    members: (members.results || []).map(row => presentMember(row, gate.canManage)),
    departments: departments.results || [],
    sync: {
      configured: Boolean(env.ROBLOX_API_KEY),
      running: syncStarted,
      everyMinutes: AUTO_SYNC_MINUTES,
      last
    }
  });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);

  const userId = cleanUserId(data.userId);
  const username = clean(data.username, 20).replace(/^@/, "");
  if (!userId && !/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return json({ ok: false, error: "Enter a valid Roblox username or user ID." }, 400);
  }

  const user = await findRobloxUser(env, { userId, username });
  if (!user) return json({ ok: false, error: "That Roblox account could not be found." }, 404);
  if (user.id === gate.actor.id) {
    return json({ ok: false, error: "You cannot manage your own directory entry." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, user.id);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  const existing = await env.DB.prepare("SELECT roblox_user_id FROM staff_profiles WHERE roblox_user_id = ?").bind(user.id).first();
  if (existing) return json({ ok: false, error: `${user.username} is already in the directory.`, userId: user.id }, 409);

  const fields = collectFields(data);
  if (!(await departmentExists(env, fields.department_id))) return json({ ok: false, error: "Unknown department." }, 400);

  const role = await lookupGroupRole(user.id);
  const now = nowIso();
  const row = {
    roblox_user_id: user.id,
    roblox_username: user.username,
    display_name: fields.display_name ?? user.displayName,
    department_id: fields.department_id ?? null,
    position: fields.position ?? (role?.rank ? role.name : null),
    status: fields.status ?? "active",
    group_rank: role ? role.rank : null,
    group_role: role ? role.name : null,
    discord_username: fields.discord_username ?? null,
    discord_id: fields.discord_id ?? null,
    timezone: fields.timezone ?? null,
    joined_at: fields.joined_at ?? now.slice(0, 10),
    bio: fields.bio ?? null,
    created_at: now,
    updated_at: now,
    updated_by: gate.actor.id,
    last_synced_at: role ? now : null
  };
  const columns = Object.keys(row);
  await env.DB.prepare(`INSERT INTO staff_profiles (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .bind(...Object.values(row)).run();

  if (!row.discord_id && bloxlinkConfigured(env)) {
    try {
      await saveDiscordStatement(env, user.id, await bloxlinkDiscord(env, user.id)).run();
    } catch (error) {
      console.error("Bloxlink lookup failed", String(error));
    }
  }

  await audit(env, gate.actor, "member.added", user.id, `Added ${user.username} to the staff directory`);
  return json({ ok: true, userId: user.id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const userId = cleanUserId(data?.userId);
  if (!userId) return json({ ok: false, error: "Invalid request" }, 400);
  if (userId === gate.actor.id) {
    return json({ ok: false, error: "You cannot edit your own directory entry." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, userId);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  const profile = await env.DB.prepare("SELECT * FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  const fields = collectFields(data);
  if (!Object.keys(fields).length) return json({ ok: false, error: "Nothing to update." }, 400);
  if (!(await departmentExists(env, fields.department_id))) return json({ ok: false, error: "Unknown department." }, 400);

  const changed = Object.keys(fields).filter(column => (profile[column] ?? null) !== fields[column]);
  if (!changed.length) return json({ ok: true, changed: [] });
  // Discord details typed in by hand are never overwritten by Bloxlink afterwards.
  if (changed.some(column => column === "discord_id" || column === "discord_username")) {
    fields.discord_source = "manual";
    changed.push("discord_source");
  }

  const now = nowIso();
  const sets = changed.map(column => `${column} = ?`).concat("updated_at = ?", "updated_by = ?");
  await env.DB.prepare(`UPDATE staff_profiles SET ${sets.join(", ")} WHERE roblox_user_id = ?`)
    .bind(...changed.map(column => fields[column]), now, gate.actor.id, userId).run();

  await audit(env, gate.actor, "member.updated", userId,
    `Updated ${profile.roblox_username}: ${changed.map(column => column.replace(/_/g, " ")).join(", ")}`);
  return json({ ok: true, changed });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const userId = cleanUserId(new URL(request.url).searchParams.get("user"));
  if (!userId) return json({ ok: false, error: "Invalid request" }, 400);
  if (userId === gate.actor.id) {
    return json({ ok: false, error: "You cannot remove yourself from the directory." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, userId);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  const profile = await env.DB.prepare("SELECT roblox_username FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM staff_profiles WHERE roblox_user_id = ?").bind(userId),
    env.DB.prepare("UPDATE departments SET lead_user_id = NULL WHERE lead_user_id = ?").bind(userId)
  ]);
  await audit(env, gate.actor, "member.removed", userId,
    `Removed ${profile.roblox_username} from the directory (notes and actions kept)`);
  return json({ ok: true });
});
