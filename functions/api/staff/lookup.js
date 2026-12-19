import {
  guard, json, wrap, readJson, clean, cleanUserId, audit, avatarUrl,
  findRobloxUser, lookupGroupRole, bloxlinkConfigured, bloxlinkDiscord, saveDiscordStatement, hierarchyCheck
} from "../../_shared/staff.js";

/**
 * GET /api/staff/lookup?username=<name> or ?user=<id>
 * Management lookup: Roblox profile, group rank, whether they are in the directory, and their
 * Discord account through Bloxlink.
 */
export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const params = new URL(request.url).searchParams;
  const userId = cleanUserId(params.get("user"));
  const username = clean(params.get("username"), 20).replace(/^@/, "");
  if (!userId && !/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return json({ ok: false, error: "Enter a Roblox username (3-20 letters, numbers or underscores) or a user ID." }, 400);
  }

  const user = await findRobloxUser(env, { userId, username });
  if (!user) return json({ ok: false, error: "No Roblox account with that name or ID." }, 404);

  const [role, profile, discord] = await Promise.all([
    lookupGroupRole(user.id),
    env.DB.prepare("SELECT roblox_user_id, status, discord_id, discord_username FROM staff_profiles WHERE roblox_user_id = ?").bind(user.id).first(),
    bloxlinkDiscord(env, user.id).catch(error => ({ configured: true, found: false, error: error.message }))
  ]);

  return json({
    ok: true,
    roblox: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: avatarUrl(user.id),
      profileUrl: `https://www.roblox.com/users/${user.id}/profile`
    },
    group: role,
    inDirectory: Boolean(profile),
    profile,
    discord
  });
});

/** POST { userId } — look the member up on Bloxlink now and save their Discord details to their profile. */
export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const userId = cleanUserId(data?.userId);
  if (!userId) return json({ ok: false, error: "Invalid request" }, 400);
  if (userId === gate.actor.id) {
    return json({ ok: false, error: "You cannot manage your own Discord link." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, userId);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);
  if (!bloxlinkConfigured(env)) {
    return json({ ok: false, error: "Bloxlink is not set up. Add BLOXLINK_API_KEY and DISCORD_GUILD_ID in Cloudflare." }, 400);
  }

  const profile = await env.DB.prepare("SELECT roblox_username FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  let result;
  try {
    result = await bloxlinkDiscord(env, userId);
  } catch (error) {
    return json({ ok: false, error: error.message }, 502);
  }
  await saveDiscordStatement(env, userId, result).run();
  if (result.found) {
    await audit(env, gate.actor, "member.discord_linked", userId, `Linked ${profile.roblox_username}'s Discord from Bloxlink`);
  }
  return json({ ok: true, discord: result });
});
