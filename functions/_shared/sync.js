import {
  audit, nowIso, robloxCloud, lookupRobloxUsers, RobloxCloudError,
  bloxlinkConfigured, bloxlinkDiscord, saveDiscordStatement,
  GROUP_ID, DIRECTORY_MIN_RANK, MANAGEMENT_MIN_RANK
} from "./staff.js";

const SUBREQUEST_BUDGET = 46;   // of Cloudflare's 50 per request on the free plan

export const AUTO_SYNC_MINUTES = 10;
const FORCE_GAP_SECONDS = 20;   // even a manual sync waits this long after the last one started
const MAX_MEMBER_PAGES = 15;    // Cloudflare caps subrequests per invocation (50 on the free plan)
const MAX_CLOUD_NAME_LOOKUPS = 25; // per sync; the rest are picked up by the next sync
export const SYSTEM_ACTOR = { id: "system", name: "Automatic Roblox sync" };

/**
 * Atomically claims the right to run a sync, so simultaneous page loads cannot run two at once.
 * Returns true when this request should sync now.
 */
export async function claimSync(env, { force = false } = {}) {
  const now = nowIso();
  const gapMs = force ? FORCE_GAP_SECONDS * 1000 : AUTO_SYNC_MINUTES * 60000;
  const cutoff = new Date(Date.now() - gapMs).toISOString();
  const result = await env.DB.prepare(
    "UPDATE portal_state SET value = ?, updated_at = ? WHERE key = 'roblox_sync_started' AND (value IS NULL OR value < ?)"
  ).bind(now, now, cutoff).run();
  return (result.meta?.changes || 0) > 0;
}

export async function lastSyncResult(env) {
  const row = await env.DB.prepare("SELECT value FROM portal_state WHERE key = 'roblox_sync_result'").first();
  try { return row?.value ? JSON.parse(row.value) : null; } catch { return null; }
}

async function saveResult(env, result) {
  await env.DB.prepare("UPDATE portal_state SET value = ?, updated_at = ? WHERE key = 'roblox_sync_result'")
    .bind(JSON.stringify(result), result.at).run();
}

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
    if (!(error instanceof RobloxCloudError) || !env.ROBLOX_API_KEY) throw error;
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

async function runSync(env, actor) {
  const groupId = env.ROBLOX_GROUP_ID || GROUP_ID;
  const roles = await groupRoles(env, groupId);
  const memberships = [];
  let complete = true, token = "", pages = 0;
  do {
    if (++pages > MAX_MEMBER_PAGES) { complete = false; break; }
    const data = await robloxCloud(env, `/cloud/v2/groups/${groupId}/memberships?maxPageSize=100${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
    memberships.push(...(data?.groupMemberships || []));
    token = data?.nextPageToken || "";
  } while (token);

  // "users/123" and "groups/9/roles/456" -> ids
  const staff = new Map();
  for (const membership of memberships) {
    const userId = String(membership.user || "").split("/").pop();
    const role = roles.get(String(membership.role || "").split("/").pop());
    if (userId && role && role.rank >= DIRECTORY_MIN_RANK) staff.set(userId, role);
  }
  const existingRows = (await env.DB.prepare("SELECT roblox_user_id, roblox_username, group_rank FROM staff_profiles").all()).results || [];
  const existing = new Map(existingRows.map(row => [String(row.roblox_user_id), row]));

  // Names: the public batch lookup first. Roblox often refuses it from Cloudflare, so anyone still
  // missing a real name is looked up one by one through Open Cloud, a capped number per sync.
  const names = await lookupRobloxUsers([...staff.keys()]);
  const needNames = [...staff.keys()].filter(userId => !names.has(userId) &&
    (!existing.has(userId) || /^User \d+$/.test(existing.get(userId).roblox_username || "")));
  for (const userId of needNames.slice(0, MAX_CLOUD_NAME_LOOKUPS)) {
    const user = await robloxCloud(env, `/cloud/v2/users/${userId}`).catch(() => null);
    if (user?.name) names.set(userId, { username: user.name, displayName: user.displayName || user.name });
  }
  const managementDept = await env.DB.prepare("SELECT id FROM departments WHERE id = 'dept-management'").first();
  const now = nowIso();
  const statements = [];
  let added = 0, updated = 0, departed = 0;

  for (const [userId, role] of staff) {
    const user = names.get(userId);
    if (existing.has(userId)) {
      updated++;
      statements.push(env.DB.prepare(
        `UPDATE staff_profiles SET roblox_username = COALESCE(?, roblox_username),
           display_name = CASE WHEN display_name IS NULL OR display_name = '' THEN ? ELSE display_name END,
           group_rank = ?, group_role = ?, last_synced_at = ? WHERE roblox_user_id = ?`
      ).bind(user?.username || null, user?.displayName || null, role.rank, role.name, now, userId));
    } else {
      added++;
      const department = role.rank >= MANAGEMENT_MIN_RANK && managementDept ? managementDept.id : null;
      statements.push(env.DB.prepare(
        `INSERT OR IGNORE INTO staff_profiles (roblox_user_id, roblox_username, display_name, department_id, position, status,
          group_rank, group_role, joined_at, created_at, updated_at, updated_by, last_synced_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(userId, user?.username || `User ${userId}`, user?.displayName || null, department, role.name,
        role.rank, role.name, now.slice(0, 10), now, now, actor.id, now));
    }
  }

  // Only flag departures when every page was read, so a partial sync cannot mislabel anyone.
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

  // Discord details from Bloxlink for anyone without them, using whatever request budget is left.
  // People Bloxlink has no link for are re-checked at most once a week.
  const used = 2 + pages + Math.ceil(staff.size / 100) + Math.min(needNames.length, MAX_CLOUD_NAME_LOOKUPS);
  let discordFilled = 0;
  if (bloxlinkConfigured(env)) {
    discordFilled = await fillDiscordFromBloxlink(env, SUBREQUEST_BUDGET - used);
  }

  const summary = `${added} added, ${updated} refreshed, ${departed} below staff rank` +
    `${discordFilled ? `, ${discordFilled} Discord linked` : ""}${complete ? "" : " (partial)"}`;
  return { added, updated, departed, discordFilled, complete, summary };
}

async function fillDiscordFromBloxlink(env, budget) {
  const perLookup = env.DISCORD_BOT_TOKEN ? 2 : 1;
  const limit = Math.floor(budget / perLookup);
  if (limit < 1) return 0;
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const rows = (await env.DB.prepare(
    `SELECT roblox_user_id FROM staff_profiles
     WHERE (discord_id IS NULL OR discord_id = '') AND (discord_checked_at IS NULL OR discord_checked_at < ?)
     ORDER BY COALESCE(group_rank, 0) DESC LIMIT ?`
  ).bind(weekAgo, limit).all()).results || [];

  let filled = 0;
  const statements = [];
  for (const row of rows) {
    try {
      const result = await bloxlinkDiscord(env, row.roblox_user_id);
      statements.push(saveDiscordStatement(env, row.roblox_user_id, result));
      if (result.found) filled++;
    } catch (error) {
      console.error("Bloxlink lookup failed", String(error));
      break; // a bad key or rate limit fails every lookup; try again next sync
    }
  }
  if (statements.length) await env.DB.batch(statements);
  return filled;
}

/**
 * Runs a sync and records the outcome. Never throws for Roblox problems: the error is saved
 * and returned so the portal can show it. Manual syncs, and automatic ones that changed
 * something, are written to the audit log.
 */
export async function syncDirectory(env, actor = SYSTEM_ACTOR) {
  const at = nowIso();
  try {
    const outcome = await runSync(env, actor);
    const result = { ok: true, at, by: actor.name, ...outcome };
    await saveResult(env, result);
    if (actor !== SYSTEM_ACTOR || outcome.added || outcome.departed) {
      await audit(env, actor, "directory.synced", null, `Roblox sync: ${outcome.summary}`);
    }
    return result;
  } catch (error) {
    if (!(error instanceof RobloxCloudError)) throw error;
    const result = { ok: false, at, by: actor.name, error: error.message };
    await saveResult(env, result);
    return result;
  }
}
