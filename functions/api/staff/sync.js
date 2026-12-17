import { guard, json, wrap, audit, nowIso, GROUP_ID, STAFF_MIN_RANK, MANAGEMENT_MIN_RANK } from "../../_shared/staff.js";

// Cloudflare caps subrequests per invocation; stay well under it.
const MAX_FETCHES = 40;

/**
 * Pulls every Roblox group member at staff rank or above into the directory.
 * New members are added; existing ones get their username, group rank and role refreshed.
 * Members no longer found at staff rank are flagged, never deleted.
 */
export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;

  const groupId = env.ROBLOX_GROUP_ID || GROUP_ID;
  let fetches = 1;
  const rolesResponse = await fetch(`https://groups.roblox.com/v1/groups/${groupId}/roles`);
  if (!rolesResponse.ok) return json({ ok: false, error: `Roblox returned ${rolesResponse.status} for the group roles.` }, 502);
  const roles = ((await rolesResponse.json()).roles || []).filter(role => Number(role.rank) >= STAFF_MIN_RANK && role.memberCount !== 0);

  const found = new Map();
  let complete = true;
  for (const role of roles) {
    let cursor = "";
    do {
      if (fetches >= MAX_FETCHES) { complete = false; break; }
      const url = new URL(`https://groups.roblox.com/v1/groups/${groupId}/roles/${role.id}/users`);
      url.searchParams.set("limit", "100");
      url.searchParams.set("sortOrder", "Asc");
      if (cursor) url.searchParams.set("cursor", cursor);
      fetches++;
      const response = await fetch(url);
      if (!response.ok) { complete = false; break; }
      const page = await response.json();
      for (const user of page.data || []) {
        found.set(String(user.userId), {
          username: user.username,
          displayName: user.displayName || user.username,
          rank: Number(role.rank),
          role: role.name
        });
      }
      cursor = page.nextPageCursor || "";
    } while (cursor);
    if (!complete) break;
  }

  const existingRows = (await env.DB.prepare("SELECT roblox_user_id, group_rank FROM staff_profiles").all()).results || [];
  const existing = new Map(existingRows.map(row => [String(row.roblox_user_id), row]));
  const managementDept = await env.DB.prepare("SELECT id FROM departments WHERE id = 'dept-management'").first();
  const now = nowIso();
  const statements = [];
  let added = 0, updated = 0;

  for (const [userId, user] of found) {
    if (existing.has(userId)) {
      updated++;
      statements.push(env.DB.prepare(
        "UPDATE staff_profiles SET roblox_username = ?, group_rank = ?, group_role = ?, last_synced_at = ? WHERE roblox_user_id = ?"
      ).bind(user.username, user.rank, user.role, now, userId));
    } else {
      added++;
      const department = user.rank >= MANAGEMENT_MIN_RANK && managementDept ? managementDept.id : null;
      statements.push(env.DB.prepare(
        `INSERT INTO staff_profiles (roblox_user_id, roblox_username, display_name, department_id, position, status,
          group_rank, group_role, joined_at, created_at, updated_at, updated_by, last_synced_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(userId, user.username, user.displayName, department, user.role, user.rank, user.role,
        now.slice(0, 10), now, now, gate.actor.id, now));
    }
  }

  // Only flag departures when every role was read, so a partial sync cannot mislabel anyone.
  let departed = 0;
  if (complete) {
    for (const [userId, row] of existing) {
      if (found.has(userId) || row.group_rank === 0) continue;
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
