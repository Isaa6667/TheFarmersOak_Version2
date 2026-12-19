import { requireStaff, json } from "./session.js";

export { json };

export const GROUP_ID = "972666931";
// Who can sign in to the staff portal. Trainees (rank 10) are below this, so they cannot.
export const STAFF_MIN_RANK = 30;
// Who is imported into the staff directory. Lower than STAFF_MIN_RANK so management can see and
// manage trainees (notes, HR actions, departments) even though trainees cannot sign in.
export const DIRECTORY_MIN_RANK = 10;
export const MANAGEMENT_MIN_RANK = 180;
export const GM_MAX_RANK = 180;
export const PUB_OPS_MIN_RANK = 240;
export const LANDLORD_MIN_RANK = 255;

export const STATUSES = ["active", "loa", "suspended", "inactive", "terminated"];

export const NOTE_CATEGORIES = ["general", "disciplinary", "performance", "commendation", "follow_up"];

// status: the profile status the action applies; revoking it returns the member to "active".
export const ACTION_TYPES = {
  promotion: { label: "Promotion", changesRole: true },
  demotion: { label: "Demotion", changesRole: true },
  transfer: { label: "Department transfer", changesRole: true },
  commendation: { label: "Commendation" },
  training: { label: "Training completed" },
  verbal_warning: { label: "Verbal warning", discipline: true },
  warning: { label: "Written warning", discipline: true },
  strike: { label: "Strike", discipline: true },
  loa: { label: "Leave of absence", status: "loa" },
  suspension: { label: "Suspension", status: "suspended", discipline: true },
  reinstatement: { label: "Reinstatement", status: "active" },
  termination: { label: "Termination", status: "terminated", discipline: true },
  other: { label: "Other" }
};

export const nowIso = () => new Date().toISOString();

export function clean(value, max, { multiline = false } = {}) {
  let text = String(value ?? "");
  text = multiline
    ? text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    : text.replace(/[\u0000-\u001f\u007f]+/g, " ");
  return text.trim().slice(0, max);
}

export function cleanDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? null : text;
}

export function cleanColor(value, fallback = "#23422f") {
  const text = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : fallback;
}

export function cleanUserId(value) {
  const text = String(value ?? "").trim();
  return /^\d{1,20}$/.test(text) ? text : "";
}

export async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

/**
 * Authenticates the request and checks it may proceed.
 * Returns { response } to send back on failure, otherwise { auth, actor, canManage }.
 */
export async function guard(request, env, { management = false } = {}) {
  const result = await requireStaff(request, env);
  if (result.error) return { response: json({ ok: false, error: result.error }, result.status || 500) };
  if (!env.DB) return { response: json({ ok: false, error: "Staff storage (D1 binding DB) is not configured." }, 500) };

  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== new URL(request.url).origin) {
      return { response: json({ ok: false, error: "Invalid origin" }, 403) };
    }
    const type = request.headers.get("Content-Type") || "";
    if (request.method !== "DELETE" && !type.includes("application/json")) {
      return { response: json({ ok: false, error: "Expected a JSON request" }, 415) };
    }
  }

  const canManage = result.role === "management";
  if (management && !canManage) {
    return { response: json({ ok: false, error: "Management access is required for this." }, 403) };
  }

  let actorRank = Number(result.rank || 0);
  let actorRole = result.groupRole || "";
  if (!actorRank && result.session?.sub) {
    const liveRole = await lookupGroupRole(String(result.session.sub), env.ROBLOX_GROUP_ID || GROUP_ID);
    actorRank = Number(liveRole?.rank || 0);
    actorRole = liveRole?.name || "";
  }

  return {
    auth: result,
    canManage,
    actor: {
      id: String(result.session.sub),
      name: result.session.username || result.session.name || "Unknown",
      rank: actorRank,
      groupRole: actorRole
    }
  };
}

export async function audit(env, actor, action, targetId, summary) {
  try {
    await env.DB.prepare(
      "INSERT INTO audit_log (id, actor_id, actor_name, action, target_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), actor.id, actor.name, action, targetId || null, clean(summary, 500), nowIso()).run();
  } catch (error) {
    console.error("Audit log write failed", String(error));
  }
}

/** Wraps a handler so a missing migration gives a clear message instead of a bare 500. */
export function wrap(handler) {
  return async context => {
    try {
      return await handler(context);
    } catch (error) {
      const message = String(error?.message || error);
      console.error("Staff API error", message);
      if (/no such table|no such column/i.test(message)) {
        return json({ ok: false, error: "The staff directory tables are missing. Apply every file in migrations/ to the D1 database (see STAFF_PORTAL_SETUP.md)." }, 500);
      }
      return json({ ok: false, error: "Something went wrong on the server." }, 500);
    }
  };
}

export const avatarUrl = userId =>
  `/api/avatar?user=${encodeURIComponent(userId)}`;

export const MEMBER_SELECT = `SELECT p.*, d.name AS department_name, d.color AS department_color,
  (SELECT COUNT(*) FROM staff_notes n WHERE n.roblox_user_id = p.roblox_user_id) AS note_count,
  (SELECT COUNT(*) FROM staff_notes n WHERE n.roblox_user_id = p.roblox_user_id AND n.category = 'disciplinary') AS disciplinary_notes,
  (SELECT COUNT(*) FROM staff_actions a WHERE a.roblox_user_id = p.roblox_user_id AND a.status = 'active'
     AND a.action_type IN ('verbal_warning', 'warning', 'strike')) AS active_warnings,
  (SELECT MAX(a.created_at) FROM staff_actions a WHERE a.roblox_user_id = p.roblox_user_id) AS last_action_at
  FROM staff_profiles p LEFT JOIN departments d ON d.id = p.department_id`;

const PRIVATE_FIELDS = ["note_count", "disciplinary_notes", "active_warnings", "last_action_at", "discord_id", "updated_by", "discord_checked_at"];

/** Shapes a profile row for the client; non-management staff do not see management-only fields. */
export function presentMember(row, canManage) {
  const member = { ...row, avatar_url: avatarUrl(row.roblox_user_id) };
  if (!canManage) for (const field of PRIVATE_FIELDS) delete member[field];
  return member;
}

export class RobloxCloudError extends Error {}

/** Calls Roblox Open Cloud with ROBLOX_API_KEY. Returns parsed JSON, or null for a 404. */
export async function robloxCloud(env, path, { method = "GET", body } = {}) {
  if (!env.ROBLOX_API_KEY) {
    throw new RobloxCloudError("ROBLOX_API_KEY is not set in Cloudflare Pages. Add it as a secret (see STAFF_PORTAL_SETUP.md).");
  }
  const headers = { "x-api-key": env.ROBLOX_API_KEY };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`https://apis.roblox.com${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 404) return null;
  if (response.status === 400) {
    const detail = await response.json().catch(() => ({}));
    throw new RobloxCloudError(`Roblox rejected the request: ${detail.message || detail.errors?.[0]?.message || "bad request"}.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new RobloxCloudError(`Roblox refused the API key (${response.status}). Check ROBLOX_API_KEY has the permission this needs and is allowed for this group or game.`);
  }
  if (!response.ok) throw new RobloxCloudError(`Roblox Open Cloud returned ${response.status}.`);
  return response.json();
}

/** Usernames and display names for up to 100 user IDs per request. */
export async function lookupRobloxUsers(userIds) {
  const users = new Map();
  for (let i = 0; i < userIds.length; i += 100) {
    const response = await fetch("https://users.roblox.com/v1/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds: userIds.slice(i, i + 100).map(Number), excludeBannedUsers: false })
    });
    if (!response.ok) continue;
    for (const user of (await response.json()).data || []) {
      users.set(String(user.id), { username: user.name, displayName: user.displayName || user.name });
    }
  }
  return users;
}

export const bloxlinkConfigured = env => Boolean(env.BLOXLINK_API_KEY && env.DISCORD_GUILD_ID);

/**
 * The Discord account linked to a Roblox user through Bloxlink in the staff Discord server.
 * Needs BLOXLINK_API_KEY (a server key from the Bloxlink dashboard) and DISCORD_GUILD_ID.
 * With DISCORD_BOT_TOKEN set, the Discord username is filled in too.
 * Returns { configured, found, discordId, username, displayName, subrequests }.
 */
export async function bloxlinkDiscord(env, robloxUserId) {
  if (!bloxlinkConfigured(env)) return { configured: false, found: false, subrequests: 0 };
  const response = await fetch(
    `https://api.blox.link/v4/public/guilds/${encodeURIComponent(env.DISCORD_GUILD_ID)}/roblox-to-discord/${encodeURIComponent(robloxUserId)}`,
    { headers: { Authorization: env.BLOXLINK_API_KEY } });
  const data = await response.json().catch(() => ({}));
  if (response.status === 404) return { configured: true, found: false, subrequests: 1 };
  if (!response.ok) {
    throw new Error(`Bloxlink returned ${response.status}${data.error ? `: ${data.error}` : ""}`);
  }
  const ids = (data.discordIDs || (data.discordId ? [data.discordId] : [])).map(String);
  if (!ids.length) return { configured: true, found: false, subrequests: 1 };

  const result = { configured: true, found: true, discordId: ids[0], otherIds: ids.slice(1), username: null, displayName: null, subrequests: 1 };
  if (env.DISCORD_BOT_TOKEN) {
    result.subrequests++;
    const user = await fetch(`https://discord.com/api/v10/users/${ids[0]}`, {
      headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }
    }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (user) {
      result.username = user.username || null;
      result.displayName = user.global_name || user.username || null;
    }
  }
  return result;
}

/** Saves a Bloxlink result onto a profile without overwriting details management typed in by hand. */
export function saveDiscordStatement(env, userId, result) {
  const now = nowIso();
  if (!result.found) {
    return env.DB.prepare("UPDATE staff_profiles SET discord_checked_at = ? WHERE roblox_user_id = ?").bind(now, userId);
  }
  return env.DB.prepare(
    `UPDATE staff_profiles SET
       discord_id = CASE WHEN discord_id IS NULL OR discord_id = '' OR discord_source = 'bloxlink' THEN ? ELSE discord_id END,
       discord_username = CASE WHEN discord_username IS NULL OR discord_username = '' OR discord_source = 'bloxlink'
                               THEN COALESCE(?, discord_username) ELSE discord_username END,
       discord_source = CASE WHEN discord_id IS NULL OR discord_id = '' OR discord_source = 'bloxlink' THEN 'bloxlink' ELSE discord_source END,
       discord_checked_at = ?
     WHERE roblox_user_id = ?`
  ).bind(result.discordId, result.username, now, userId);
}

export async function lookupRobloxUser({ userId, username }) {
  if (userId) {
    const response = await fetch("https://users.roblox.com/v1/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds: [Number(userId)], excludeBannedUsers: false })
    });
    if (!response.ok) return null;
    const user = ((await response.json()).data || [])[0];
    return user ? { id: String(user.id), username: user.name, displayName: user.displayName || user.name } : null;
  }
  const response = await fetch("https://users.roblox.com/v1/usernames/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernames: [username], excludeBannedUsers: false })
  });
  if (!response.ok) return null;
  const user = ((await response.json()).data || [])[0];
  return user ? { id: String(user.id), username: user.name, displayName: user.displayName || user.name } : null;
}

export async function lookupGroupRole(userId, groupId = GROUP_ID) {
  try {
    const response = await fetch(`https://groups.roblox.com/v2/users/${encodeURIComponent(userId)}/groups/roles`);
    if (!response.ok) return null;
    const membership = ((await response.json()).data || []).find(item => String(item.group?.id) === String(groupId));
    return membership?.role ? { rank: Number(membership.role.rank || 0), name: membership.role.name || "" } : { rank: 0, name: "Not in group" };
  } catch {
    return null;
  }
}

export async function hierarchyCheck(env, actor, targetId) {
  const [actorRole, targetRole] = await Promise.all([
    lookupGroupRole(actor.id, env.ROBLOX_GROUP_ID || GROUP_ID),
    lookupGroupRole(targetId, env.ROBLOX_GROUP_ID || GROUP_ID)
  ]);
  const actorRank = Number(actorRole?.rank ?? actor.rank ?? 0);
  const targetRank = Number(targetRole?.rank ?? 0);
  if (targetRank > actorRank) {
    return { ok: false, error: "You cannot manage someone ranked above you." };
  }
  return { ok: true, actorRank, targetRank };
}

/** Roblox user by id or username: the public API first, then Open Cloud (Roblox often refuses Cloudflare). */
export async function findRobloxUser(env, { userId, username }) {
  const user = await lookupRobloxUser({ userId, username }).catch(() => null);
  if (user || !userId) return user;
  const cloud = await robloxCloud(env, `/cloud/v2/users/${userId}`).catch(() => null);
  return cloud?.name ? { id: String(userId), username: cloud.name, displayName: cloud.displayName || cloud.name } : null;
}

export const universeId = env => env.ROBLOX_UNIVERSE_ID || "10774935156";

/** Today's date in UK time, as YYYY-MM-DD. */
export const ukToday = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/* Portal settings, kept as one JSON value in portal_state. Each entry: [default, sanitiser]. */
const int = (min, max) => value => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : undefined;
};
const bool = value => typeof value === "boolean" ? value : undefined;
export const SETTINGS = {
  inactiveDays: [7, int(1, 60)],
  weeklyHoursTarget: [0, int(0, 60)],
  rotaEditRank: [MANAGEMENT_MIN_RANK, int(1, 255)],
  shiftSignups: [true, bool],
  leaveMaxDays: [30, int(1, 120)],
  leaveSetsStatus: [true, bool],
  moderationRank: [MANAGEMENT_MIN_RANK, int(1, 255)]
};

export function cleanSettings(input = {}, base = {}) {
  const out = {};
  for (const [key, [fallback, sanitise]] of Object.entries(SETTINGS)) {
    const value = key in input ? sanitise(input[key]) : undefined;
    out[key] = value !== undefined ? value : key in base ? base[key] : fallback;
  }
  return out;
}

export async function getSettings(env) {
  const row = await env.DB.prepare("SELECT value FROM portal_state WHERE key = 'settings'").first().catch(() => null);
  let stored = {};
  try { stored = row?.value ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  return cleanSettings(stored);
}

export async function saveSettings(env, settings) {
  await env.DB.prepare(
    `INSERT INTO portal_state (key, value, updated_at) VALUES ('settings', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).bind(JSON.stringify(settings), nowIso()).run();
}

/** A rank check that lets management (including allowlisted accounts with no rank) through. */
export const hasRank = (gate, minRank) => gate.canManage || Number(gate.actor.rank || 0) >= minRank;

/**
 * Puts approved leave into effect: on the first day the member's status becomes "loa", and the day after it
 * ends their previous status comes back. Cheap enough to run on every directory or leave load.
 */
export async function applyLeave(env) {
  const settings = await getSettings(env);
  if (!settings.leaveSetsStatus) return;
  const today = ukToday();
  const stamp = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE leave_requests SET applied_at = ?,
         previous_status = (SELECT p.status FROM staff_profiles p WHERE p.roblox_user_id = leave_requests.roblox_user_id)
       WHERE status = 'approved' AND applied_at IS NULL AND starts_on <= ? AND ends_on >= ?`
    ).bind(stamp, today, today),
    env.DB.prepare(
      `UPDATE staff_profiles SET status = 'loa', updated_at = ?
       WHERE status IN ('active', 'inactive')
         AND roblox_user_id IN (SELECT roblox_user_id FROM leave_requests WHERE status = 'approved' AND applied_at = ?)`
    ).bind(stamp, stamp),
    env.DB.prepare(
      `UPDATE staff_profiles SET updated_at = ?, status = COALESCE((
          SELECT CASE WHEN l.previous_status IN ('active', 'inactive') THEN l.previous_status ELSE 'active' END
          FROM leave_requests l WHERE l.roblox_user_id = staff_profiles.roblox_user_id AND l.status = 'approved'
            AND l.applied_at IS NOT NULL AND l.returned_at IS NULL AND l.ends_on < ? ORDER BY l.ends_on DESC LIMIT 1), status)
       WHERE status = 'loa' AND roblox_user_id IN (
          SELECT roblox_user_id FROM leave_requests WHERE status = 'approved' AND applied_at IS NOT NULL AND returned_at IS NULL AND ends_on < ?)
         AND roblox_user_id NOT IN (
          SELECT roblox_user_id FROM leave_requests WHERE status = 'approved' AND starts_on <= ? AND ends_on >= ?)`
    ).bind(stamp, today, today, today, today),
    env.DB.prepare(
      "UPDATE leave_requests SET returned_at = ? WHERE status = 'approved' AND applied_at IS NOT NULL AND returned_at IS NULL AND ends_on < ?"
    ).bind(stamp, today)
  ]);
}
