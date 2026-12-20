import { robloxCloud, lookupRobloxUsers, GROUP_ID as DEFAULT_GROUP_ID } from "../_shared/staff.js";

/**
 * GET /api/team: everyone in the Roblox group at or above a rank, for the public Team page.
 *
 * 1. Lists the group's roles (public API, no key needed) and keeps those at or above the rank.
 * 2. Lists the members of each role through Open Cloud. Roblox no longer lists members without a key,
 *    so this needs ROBLOX_API_KEY with group:read, the same key the staff directory sync uses.
 * 3. If Roblox cannot be read, uses the ranks the staff directory saved at its last sync.
 *
 * Optional env settings:
 *   TEAM_MIN_RANK      lowest rank shown (default 180)
 *   TEAM_HIDE_ROLES    comma-separated role names to leave off, e.g. "Maintenance"
 *   TEAM_HIDE_USERS    comma-separated Roblox user IDs to leave off (alts, bots)
 *
 * The response is cached at the edge for 10 minutes so Roblox isn't hit on every page view.
 */
const CACHE_SECONDS = 600;
const MAX_NAME_LOOKUPS = 20; // Cloudflare's free plan allows 50 subrequests per request

function json(body, cacheSeconds) {
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": cacheSeconds ? `public, max-age=60, s-maxage=${cacheSeconds}` : "no-store"
    }
  });
}

function list(value) {
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}

async function robloxJSON(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Roblox ${response.status} for ${url}`);
  return response.json();
}

const lastPart = path => String(path || "").split("/").pop();

/** User IDs of everyone holding a role. */
async function roleMembers(env, groupId, role) {
  const memberships = [];
  let token = "";
  // Each page holds up to 100 people; stop after 3 pages as a safety limit.
  for (let page = 0; page < 3; page++) {
    const query = new URLSearchParams({ maxPageSize: "100", filter: `role == 'groups/${groupId}/roles/${role.id}'` });
    if (token) query.set("pageToken", token);
    const data = await robloxCloud(env, `/cloud/v2/groups/${groupId}/memberships?${query}`);
    memberships.push(...(data?.groupMemberships || []));
    token = data?.nextPageToken || "";
    if (!token) break;
  }
  // More people than the role holds means the filter was ignored: check each person's role instead,
  // so nobody can be shown with a rank they do not have.
  const trusted = memberships.length <= Number(role.memberCount);
  return memberships.filter(item => trusted || lastPart(item.role) === String(role.id)).map(item => lastPart(item.user)).filter(Boolean);
}

async function fromRoblox(env, groupId, minRank) {
  const data = await robloxJSON(`https://groups.roblox.com/v1/groups/${groupId}/roles`);
  const roles = (data.roles || [])
    .filter(role => Number(role.rank) >= minRank && Number(role.memberCount) > 0)
    .sort((a, b) => b.rank - a.rank);
  const lists = await Promise.all(roles.map(role => roleMembers(env, groupId, role)));
  // Highest rank first, so someone with two roles is shown with the higher one.
  const people = new Map();
  lists.forEach((userIds, index) => userIds.forEach(userId => {
    if (!people.has(userId)) people.set(userId, { userId, role: roles[index].name, rank: Number(roles[index].rank) });
  }));
  return [...people.values()];
}

async function savedProfiles(env) {
  if (!env.DB) return [];
  const result = await env.DB.prepare(
    "SELECT roblox_user_id, roblox_username, display_name, group_rank, group_role FROM staff_profiles WHERE group_rank > 0"
  ).all().catch(() => null);
  return result?.results || [];
}

/** Adds usernames and display names: Roblox's public lookup, then the directory, then one by one with the key. */
async function addNames(env, people, saved) {
  const names = await lookupRobloxUsers(people.map(person => person.userId)).catch(() => new Map());
  for (const row of saved) {
    const userId = String(row.roblox_user_id);
    if (names.has(userId) || /^User \d+$/.test(row.roblox_username || "")) continue;
    names.set(userId, { username: row.roblox_username, displayName: row.display_name || row.roblox_username });
  }
  const missing = people.filter(person => !names.has(person.userId)).slice(0, MAX_NAME_LOOKUPS);
  await Promise.all(missing.map(async ({ userId }) => {
    const user = await robloxCloud(env, `/cloud/v2/users/${userId}`).catch(() => null);
    if (user?.name) names.set(userId, { username: user.name, displayName: user.displayName || user.name });
  }));
  return people.map(person => {
    const name = names.get(person.userId);
    return {
      ...person,
      username: name?.username || "",
      displayName: name?.displayName || "Team member",
      avatarUrl: `/api/avatar?user=${encodeURIComponent(person.userId)}`
    };
  });
}

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default;
  const cacheKey = new Request(`${new URL(request.url).origin}/__cache/team-v2`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const groupId = env.ROBLOX_GROUP_ID || DEFAULT_GROUP_ID;
  const minRank = Number(env.TEAM_MIN_RANK || 180);
  const hiddenRoles = new Set(list(env.TEAM_HIDE_ROLES).map(name => name.toLowerCase()));
  const hiddenUsers = new Set(list(env.TEAM_HIDE_USERS));

  const [live, saved] = await Promise.all([
    fromRoblox(env, groupId, minRank).catch(error => {
      console.error("Team list could not be read from Roblox", String(error?.message || error));
      return [];
    }),
    savedProfiles(env)
  ]);
  const source = live.length ? "roblox" : "directory";
  const found = live.length ? live : saved.filter(row => Number(row.group_rank) >= minRank)
    .map(row => ({ userId: String(row.roblox_user_id), role: row.group_role || "Staff", rank: Number(row.group_rank) }));
  const people = found.filter(person => !hiddenUsers.has(person.userId) && !hiddenRoles.has(person.role.toLowerCase()));
  if (!people.length) return json({ ok: false, error: "The team list is not available right now." }, 0);

  const members = (await addNames(env, people, saved))
    .sort((a, b) => b.rank - a.rank || a.displayName.localeCompare(b.displayName));
  // The saved list is only kept for a minute, so the page goes back to live ranks soon after Roblox recovers.
  const response = json({ ok: true, source, minRank, members }, live.length ? CACHE_SECONDS : 60);
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
