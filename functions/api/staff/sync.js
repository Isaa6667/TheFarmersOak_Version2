import {
  guard, json, wrap, audit, nowIso, robloxCloud, lookupRobloxUsers, RobloxCloudError,
  GROUP_ID, STAFF_MIN_RANK, MANAGEMENT_MIN_RANK
} from "../../_shared/staff.js";

// Cloudflare caps subrequests per invocation; stay well under it.
const MAX_MEMBER_PAGES = 30;

/** Every role in the group as id -> { name, rank }. Open Cloud first; the public endpoint as a fallback. */
async function groupRoles(env, groupId) {
  const roles = new Map();
  try {
    let token = "";
    do {
      const data = await robloxCloud(env, `/cloud/v2/groups/${groupId}/roles?maxPageSize=20${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      for (const role of data?.groupRoles || []) {
        roles.set(String(role.id), { name: role.displayName, rank: Number(role.rank || 0) });
      }
      token = data?.nextPageToken || "";
    } while (token);
  } catch (error) {
    if (error instanceof RobloxCloudError && !env.ROBLOX_API_KEY) throw error;
  }
  if (!roles.size) {
    const response = await fetch(`https://groups.roblox.com/v1/groups/${groupId}/roles`);
    if (!response.ok) throw new RobloxCloudError(`Roblox returned ${response.status} for the group roles.`);
    for (const role of (await response.json()).roles || []) {
      roles.set(String(role.id), { name: role.name, rank: Number(role.rank || 0) });
    }
  }
  return roles;
}

/**
 * Pulls every Roblox group member at staff rank or above into the directory, via Roblox Open Cloud
 * (Roblox no longer lets anonymous requests list group members).
 * New members are added; existing ones get their username, group rank and role refreshed.
 * Members no longer found at staff rank are flagged, never deleted.
 */
export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;

  const groupId = env.ROBLOX_GROUP_ID || GROUP_ID;
  let roles, memberships = [], complete = true;
  try {
    roles = await groupRoles(env, groupId);
    let token = "", pages = 0;
    do {
      if (++pages > MAX_MEMBER_PAGES) { complete = false; break; }
      const data = await robloxCloud(env, `/cloud/v2/groups/${groupId}/memberships?maxPageSize=100${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      memberships.push(...(data?.groupMemberships || []));
      token = data?.nextPageToken || "";
    } while (token);
  } catch (error) {
    if (error instanceof RobloxCloudError) return json({ ok: false, error: error.message }, 502);
    throw error;
  }

  // "users/123" and "groups/9/roles/456" -> ids
  const staff = new Map();
  for (const membership of memberships) {
    const userId = String(membership.user || "").split("/").pop();
    const role = roles.get(String(membership.role || "").split("/").pop());
    if (userId && role && role.rank >= STAFF_MIN_RANK) staff.set(userId, role);
  }
  const names = await lookupRobloxUsers([...staff.keys()]);

  const existingRows = (await env.DB.prepare("SELECT roblox_user_id, group_rank FROM staff_profiles").all()).results || [];
  const existing = new Map(existingRows.map(row => [String(row.roblox_user_id), row]));
  const managementDept = await env.DB.prepare("SELECT id FROM departments WHERE id = 'dept-management'").first();
  const now = nowIso();
  const statements = [];
  let added = 0, updated = 0;

  for (const [userId, role] of staff) {
    const user = names.get(userId);
    if (existing.has(userId)) {
      updated++;
      statements.push(env.DB.prepare(
        "UPDATE staff_profiles SET roblox_username = COALESCE(?, roblox_username), group_rank = ?, group_role = ?, last_synced_at = ? WHERE roblox_user_id = ?"
      ).bind(user?.username || null, role.rank, role.name, now, userId));
    } else {
      added++;
      const department = role.rank >= MANAGEMENT_MIN_RANK && managementDept ? managementDept.id : null;
      statements.push(env.DB.prepare(
        `INSERT INTO staff_profiles (roblox_user_id, roblox_username, display_name, department_id, position, status,
          group_rank, group_role, joined_at, created_at, updated_at, updated_by, last_synced_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(userId, user?.username || `User ${userId}`, user?.displayName || null, department, role.name,
        role.rank, role.name, now.slice(0, 10), now, now, gate.actor.id, now));
    }
  }

  // Only flag departures when every page was read, so a partial sync cannot mislabel anyone.
  let departed = 0;
  if (complete) {
    for (const [userId, row] of existing) {
      if (staff.has(userId) || row.group_rank === 0) continue;
      departed++;
      statements.push(env.DB.prepare(
        "UPDATE staff_profiles SET group_rank = 0, group_role = 'Below staff rank', last_synced_at = ? WHERE roblox_user_id = ?"
      ).bind(now, userId));
    }
  }

  for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50));

  const summary = `Roblox sync: ${added} added, ${updated} refreshed, ${departed} below staff rank${complete ? "" : " (partial)"}`;
  await audit(env, gate.actor, "directory.synced", null, summary);
  return json({ ok: true, added, updated, departed, complete, summary });
});
