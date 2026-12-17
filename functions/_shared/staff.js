import { requireStaff, json } from "./session.js";

export { json };

export const GROUP_ID = "972666931";
export const STAFF_MIN_RANK = 30;
export const MANAGEMENT_MIN_RANK = 180;

export const STATUSES = ["active", "loa", "suspended", "inactive", "terminated"];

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

  return {
    auth: result,
    canManage,
    actor: {
      id: String(result.session.sub),
      name: result.session.username || result.session.name || "Unknown"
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
        return json({ ok: false, error: "The staff directory tables are missing. Apply migrations/0002_staff_directory.sql to the D1 database." }, 500);
      }
      return json({ ok: false, error: "Something went wrong on the server." }, 500);
    }
  };
}

export const avatarUrl = userId =>
  `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(userId)}&width=150&height=150&format=png`;

export const MEMBER_SELECT = `SELECT p.*, d.name AS department_name, d.color AS department_color,
  (SELECT COUNT(*) FROM staff_notes n WHERE n.roblox_user_id = p.roblox_user_id) AS note_count,
  (SELECT COUNT(*) FROM staff_actions a WHERE a.roblox_user_id = p.roblox_user_id AND a.status = 'active'
     AND a.action_type IN ('verbal_warning', 'warning', 'strike')) AS active_warnings,
  (SELECT MAX(a.created_at) FROM staff_actions a WHERE a.roblox_user_id = p.roblox_user_id) AS last_action_at
  FROM staff_profiles p LEFT JOIN departments d ON d.id = p.department_id`;

const PRIVATE_FIELDS = ["note_count", "active_warnings", "last_action_at", "discord_id", "updated_by"];

/** Shapes a profile row for the client; non-management staff do not see management-only fields. */
export function presentMember(row, canManage) {
  const member = { ...row, avatar_url: avatarUrl(row.roblox_user_id) };
  if (!canManage) for (const field of PRIVATE_FIELDS) delete member[field];
  return member;
}

export class RobloxCloudError extends Error {}

/** Calls Roblox Open Cloud with ROBLOX_API_KEY. Returns parsed JSON, or null for a 404. */
export async function robloxCloud(env, path) {
  if (!env.ROBLOX_API_KEY) {
    throw new RobloxCloudError("ROBLOX_API_KEY is not set in Cloudflare Pages. Add it as a secret (see STAFF_PORTAL_SETUP.md).");
  }
  const response = await fetch(`https://apis.roblox.com${path}`, { headers: { "x-api-key": env.ROBLOX_API_KEY } });
  if (response.status === 404) return null;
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
