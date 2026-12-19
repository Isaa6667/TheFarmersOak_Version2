import {
  guard, json, wrap, readJson, clean, audit, nowIso, getSettings, saveSettings, cleanSettings, SETTINGS
} from "../../_shared/staff.js";

/**
 * GET   /api/staff/settings  your own editable details and the portal settings
 * PATCH /api/staff/settings  { timezone, bio, discordUsername, displayName }  edit your own details
 * PUT   /api/staff/settings  { settings: {...} }  management: change the portal settings
 */

const SELF_FIELDS = {
  displayName: ["display_name", value => clean(value, 50) || null],
  timezone: ["timezone", value => clean(value, 50) || null],
  discordUsername: ["discord_username", value => clean(value, 50) || null],
  bio: ["bio", value => clean(value, 1000, { multiline: true }) || null]
};

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const [settings, profile] = await Promise.all([
    getSettings(env),
    env.DB.prepare("SELECT roblox_user_id, roblox_username, display_name, timezone, discord_username, bio FROM staff_profiles WHERE roblox_user_id = ?")
      .bind(gate.actor.id).first()
  ]);
  return json({
    ok: true,
    settings,
    defaults: Object.fromEntries(Object.entries(SETTINGS).map(([key, [fallback]]) => [key, fallback])),
    profile: profile || null,
    rank: gate.actor.rank,
    canManage: gate.canManage
  });
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);

  const profile = await env.DB.prepare("SELECT discord_username FROM staff_profiles WHERE roblox_user_id = ?").bind(gate.actor.id).first();
  if (!profile) return json({ ok: false, error: "You are not in the staff directory yet, so there is nothing to edit." }, 404);

  const sets = [];
  const values = [];
  for (const [key, [column, sanitise]] of Object.entries(SELF_FIELDS)) {
    if (!(key in data)) continue;
    sets.push(`${column} = ?`);
    values.push(sanitise(data[key]));
  }
  if (!sets.length) return json({ ok: false, error: "Nothing to save." }, 400);
  if ("discordUsername" in data && (clean(data.discordUsername, 50) || null) !== (profile.discord_username || null)) {
    sets.push("discord_source = 'manual'");
  }
  sets.push("updated_at = ?", "updated_by = ?");
  values.push(nowIso(), gate.actor.id, gate.actor.id);

  await env.DB.prepare(`UPDATE staff_profiles SET ${sets.join(", ")} WHERE roblox_user_id = ?`).bind(...values).run();
  await audit(env, gate.actor, "profile.self_updated", gate.actor.id, "Updated their own profile details");
  return json({ ok: true });
});

export const onRequestPut = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data?.settings || typeof data.settings !== "object") return json({ ok: false, error: "Invalid request" }, 400);

  const current = await getSettings(env);
  const next = cleanSettings(data.settings, current);
  const changed = Object.keys(next).filter(key => next[key] !== current[key]);
  if (!changed.length) return json({ ok: true, settings: next });

  await saveSettings(env, next);
  await audit(env, gate.actor, "settings.updated", null,
    `Changed portal settings: ${changed.map(key => `${key} ${current[key]} → ${next[key]}`).join(", ")}`);
  return json({ ok: true, settings: next });
});
