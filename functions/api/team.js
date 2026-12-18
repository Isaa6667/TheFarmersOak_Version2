/**
 * GET /api/team — the live management roster, read straight from the Roblox group.
 *
 * 1. Lists the group's roles (public API, no key needed).
 * 2. Keeps roles at or above MIN_RANK (env TEAM_MIN_RANK, default 180).
 * 3. Lists every member of each of those roles.
 *
 * Optional env settings:
 *   TEAM_MIN_RANK      lowest rank shown (default 180)
 *   TEAM_HIDE_ROLES    comma-separated role names to leave off, e.g. "Maintenance"
 *   TEAM_HIDE_USERS    comma-separated Roblox user IDs to leave off (alts, bots)
 *
 * The response is cached at the edge for 10 minutes so Roblox isn't hit on every page view.
 */
const GROUP_ID = 972666931;
const CACHE_SECONDS = 600;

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

async function roleMembers(roleId) {
  const users = [];
  let cursor = "";
  // Each page holds up to 100 people; stop after 10 pages as a safety limit.
  for (let page = 0; page < 10; page++) {
    const url = `https://groups.roblox.com/v1/groups/${GROUP_ID}/roles/${roleId}/users?limit=100&sortOrder=Asc` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const data = await robloxJSON(url);
    users.push(...(data.data || []));
    cursor = data.nextPageCursor;
    if (!cursor) break;
  }
  return users;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).origin + "/api/team", { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const minRank = Number(env.TEAM_MIN_RANK || 180);
  const hiddenRoles = new Set(list(env.TEAM_HIDE_ROLES).map(name => name.toLowerCase()));
  const hiddenUsers = new Set(list(env.TEAM_HIDE_USERS));

  let roles;
  try {
    const data = await robloxJSON(`https://groups.roblox.com/v1/groups/${GROUP_ID}/roles`);
    roles = (data.roles || []).filter(role =>
      Number(role.rank) >= minRank &&
      Number(role.memberCount) > 0 &&
      !hiddenRoles.has(String(role.name).toLowerCase()));
  } catch (error) {
    return json({ ok: false, error: "Could not reach the Roblox group right now." }, 0);
  }

  const members = [];
  const seen = new Set();
  const results = await Promise.allSettled(roles.map(role => roleMembers(role.id)));

  results.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const role = roles[index];
    for (const user of result.value) {
      const userId = String(user.userId);
      if (seen.has(userId) || hiddenUsers.has(userId)) continue;
      seen.add(userId);
      members.push({
        userId,
        username: user.username || "",
        displayName: user.displayName || user.username || "",
        role: role.name,
        rank: Number(role.rank),
        avatarUrl: `/api/avatar?user=${encodeURIComponent(userId)}`
      });
    }
  });

  members.sort((a, b) => b.rank - a.rank || a.displayName.localeCompare(b.displayName));

  const allLoaded = results.every(result => result.status === "fulfilled");
  const response = json({ ok: true, configured: true, groupId: GROUP_ID, minRank, members }, allLoaded ? CACHE_SECONDS : 0);
  if (allLoaded) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
