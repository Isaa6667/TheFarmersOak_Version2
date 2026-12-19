import {
  guard, json, wrap, readJson, clean, cleanUserId, audit, nowIso, getSettings, hasRank,
  robloxCloud, RobloxCloudError, universeId, findRobloxUser, lookupGroupRole, GROUP_ID, avatarUrl
} from "../../_shared/staff.js";

/**
 * Game bans through Roblox's ban system (Open Cloud user restrictions): the same bans as
 * Players:BanAsync, the Creator Dashboard, and admin systems that use the Roblox ban API.
 * GET  /api/staff/moderation   current bans, Roblox's ban history and the portal's own log
 * POST /api/staff/moderation   { username|userId, durationHours (0 = permanent), reason, displayReason, excludeAlts }
 *                              { userId, unban: true, reason }
 * Needs ROBLOX_API_KEY with universe.user-restriction:read and :write for the game.
 * Who can use it: rank >= settings.moderationRank (management always can).
 */

const NAME_LOOKUPS = 20;
const idOf = path => String(path || "").split("/").pop();
const seconds = duration => duration ? Number(String(duration).replace(/s$/, "")) || null : null;

async function access(request, env) {
  const gate = await guard(request, env);
  if (gate.response) return gate;
  const settings = await getSettings(env);
  if (!hasRank(gate, settings.moderationRank)) {
    return { response: json({ ok: false, error: "You do not have access to game moderation." }, 403) };
  }
  return gate;
}

async function names(env, ids) {
  const out = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return out;
  const placeholders = unique.map(() => "?").join(",");
  const [profiles, logged] = await Promise.all([
    env.DB.prepare(`SELECT roblox_user_id AS id, roblox_username AS name FROM staff_profiles WHERE roblox_user_id IN (${placeholders})`).bind(...unique).all(),
    env.DB.prepare(`SELECT roblox_user_id AS id, username AS name FROM game_moderation WHERE username IS NOT NULL AND roblox_user_id IN (${placeholders})`).bind(...unique).all()
  ]);
  for (const row of [...(logged.results || []), ...(profiles.results || [])]) out.set(String(row.id), row.name);
  const missing = unique.filter(id => !out.has(id)).slice(0, NAME_LOOKUPS);
  await Promise.all(missing.map(async id => {
    const user = await robloxCloud(env, `/cloud/v2/users/${id}`).catch(() => null);
    if (user?.name) out.set(id, user.name);
  }));
  return out;
}

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await access(request, env);
  if (gate.response) return gate.response;
  const base = `/cloud/v2/universes/${universeId(env)}`;

  const localLog = await env.DB.prepare("SELECT * FROM game_moderation ORDER BY created_at DESC LIMIT 100").all();
  let restrictions = [];
  let logs = [];
  let error = null;
  try {
    const [list, history] = await Promise.all([
      robloxCloud(env, `${base}/user-restrictions?maxPageSize=100`),
      robloxCloud(env, `${base}/user-restrictions:listLogs?maxPageSize=50`).catch(() => null)
    ]);
    restrictions = (list?.userRestrictions || []).filter(item => item.gameJoinRestriction?.active);
    logs = history?.logs || [];
  } catch (caught) {
    error = caught instanceof RobloxCloudError ? caught.message : "Could not reach Roblox.";
  }

  const lookup = await names(env, [
    ...restrictions.map(item => idOf(item.user)),
    ...logs.map(item => idOf(item.user)),
    ...logs.map(item => idOf(item.moderator?.robloxUser))
  ]).catch(() => new Map());

  const bans = restrictions.map(item => {
    const restriction = item.gameJoinRestriction;
    const userId = idOf(item.user);
    const duration = seconds(restriction.duration);
    const start = Date.parse(restriction.startTime || "") || null;
    return {
      userId,
      name: lookup.get(userId) || null,
      avatarUrl: avatarUrl(userId),
      startTime: restriction.startTime || null,
      durationSeconds: duration,
      expiresAt: start && duration ? new Date(start + duration * 1000).toISOString() : null,
      privateReason: restriction.privateReason || "",
      displayReason: restriction.displayReason || "",
      excludeAltAccounts: Boolean(restriction.excludeAltAccounts),
      inherited: Boolean(restriction.inherited)
    };
  }).filter(ban => !ban.expiresAt || Date.parse(ban.expiresAt) > Date.now())
    .sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)));

  const history = logs.map(item => {
    const userId = idOf(item.user);
    const moderatorId = idOf(item.moderator?.robloxUser);
    return {
      userId,
      name: lookup.get(userId) || null,
      active: Boolean(item.active),
      createTime: item.createTime || item.startTime || null,
      durationSeconds: seconds(item.duration),
      privateReason: item.privateReason || "",
      displayReason: item.displayReason || "",
      moderator: moderatorId ? (lookup.get(moderatorId) || `User ${moderatorId}`) : item.moderator?.gameServerScript ? "In-game script" : "Roblox"
    };
  });

  return json({
    ok: true,
    configured: Boolean(env.ROBLOX_API_KEY),
    error,
    bans,
    history,
    log: localLog.results || []
  });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await access(request, env);
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);

  const username = clean(data.username, 20).replace(/^@/, "");
  let userId = cleanUserId(data.userId);
  if (!userId && !/^[A-Za-z0-9_]{3,20}$/.test(username)) return json({ ok: false, error: "Enter a Roblox username or user ID." }, 400);
  const user = await findRobloxUser(env, { userId, username }).catch(() => null);
  if (!user && !userId) {
    return json({ ok: false, error: "Roblox could not find that username. Try their user ID instead." }, 404);
  }
  userId = user?.id || userId;
  const name = user?.username || username || null;
  if (userId === gate.actor.id) return json({ ok: false, error: "You cannot ban yourself." }, 400);

  const unban = Boolean(data.unban);
  const reason = clean(data.reason, 1000, { multiline: true });
  const displayReason = clean(data.displayReason, 400);
  if (!unban && reason.length < 3) return json({ ok: false, error: "Give a reason for the ban (only staff see it)." }, 400);

  if (!unban) {
    const [actorRole, targetRole] = await Promise.all([
      gate.actor.rank ? Promise.resolve({ rank: gate.actor.rank }) : lookupGroupRole(gate.actor.id, env.ROBLOX_GROUP_ID || GROUP_ID),
      lookupGroupRole(userId, env.ROBLOX_GROUP_ID || GROUP_ID)
    ]);
    if (Number(targetRole?.rank || 0) >= Number(actorRole?.rank || 0) && Number(targetRole?.rank || 0) > 0) {
      return json({ ok: false, error: "You cannot ban someone ranked the same as or above you in the group." }, 403);
    }
  }

  const hours = Math.min(Math.max(Number(data.durationHours) || 0, 0), 24 * 3650);
  const restriction = unban
    ? { active: false }
    : {
        active: true,
        privateReason: `${reason} (banned by ${gate.actor.name} via staff portal)`.slice(0, 1000),
        displayReason: displayReason || "You have been banned from The Farmers Oak.",
        excludeAltAccounts: Boolean(data.excludeAlts),
        ...(hours ? { duration: `${Math.round(hours * 3600)}s` } : {})
      };

  try {
    await robloxCloud(env, `/cloud/v2/universes/${universeId(env)}/user-restrictions/${userId}?updateMask=gameJoinRestriction`, {
      method: "PATCH",
      body: { gameJoinRestriction: restriction }
    });
  } catch (caught) {
    const message = caught instanceof RobloxCloudError ? caught.message : "Could not reach Roblox.";
    return json({ ok: false, error: message }, 502);
  }

  await env.DB.prepare(
    `INSERT INTO game_moderation (id, roblox_user_id, username, action, duration_seconds, reason, display_reason, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), userId, name, unban ? "unban" : "ban", unban || !hours ? null : Math.round(hours * 3600),
    reason || null, unban ? null : restriction.displayReason, gate.actor.id, gate.actor.name, nowIso()).run();
  const plural = (count, unit) => `${+count.toFixed(1)} ${unit}${count === 1 ? "" : "s"}`;
  const length = hours ? `for ${hours >= 24 ? plural(hours / 24, "day") : plural(hours, "hour")}` : "permanently";
  await audit(env, gate.actor, unban ? "game.unban" : "game.ban", userId,
    unban ? `Unbanned ${name || userId} from the game` : `Banned ${name || userId} from the game ${length}: ${reason}`);
  return json({ ok: true, userId, username: name });
});
