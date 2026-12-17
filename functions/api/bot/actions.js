import { json, wrap, readJson, clean, cleanUserId, audit, nowIso, ACTION_TYPES } from "../../_shared/staff.js";
import { refuseUnlessBot } from "../../_shared/bot.js";
import { revokeAction } from "../../_shared/actions.js";

// What the bot's commands may record. These are already DMed and logged by the bot, so they are not queued back to it.
const FROM_DISCORD = ["warning", "strike", "demotion", "termination", "promotion"];

const actorFrom = data => ({
  id: `discord:${cleanUserId(data?.actorId) || "unknown"}`,
  name: `${clean(data?.actorName, 60) || "Unknown"} (Discord)`
});

/** POST: an infraction, promotion or demotion given with a Discord command. Sending the same one twice is harmless. */
export const onRequestPost = wrap(async ({ request, env }) => {
  const refused = await refuseUnlessBot(request, env);
  if (refused) return refused;
  const data = await readJson(request);
  const externalId = clean(data?.externalId, 100);
  const userId = cleanUserId(data?.robloxUserId);
  const type = String(data?.type || "");
  const details = clean(data?.details, 2000, { multiline: true }) || "No reason given";
  if (!externalId || !userId || !FROM_DISCORD.includes(type)) return json({ ok: false, error: "Invalid action." }, 400);

  const known = await env.DB.prepare("SELECT action_id FROM discord_links WHERE external_id = ?").bind(externalId).first();
  if (known) return json({ ok: true, id: known.action_id });
  const profile = await env.DB.prepare("SELECT roblox_username FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "They aren't in the staff directory." }, 404);

  const actor = actorFrom(data);
  const definition = ACTION_TYPES[type];
  const id = crypto.randomUUID();
  const now = nowIso();
  const given = Number(data?.at) > 0 ? new Date(Math.min(Number(data.at) * 1000, Date.now())).toISOString() : now;
  const statements = [
    env.DB.prepare(
      `INSERT INTO staff_actions (id, roblox_user_id, action_type, details, effective_at, status, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    ).bind(id, userId, type, details, given.slice(0, 10), actor.id, actor.name, given),
    env.DB.prepare("INSERT INTO discord_links (external_id, action_id, created_at) VALUES (?, ?, ?)").bind(externalId, id, now)
  ];
  if (definition.status) {
    statements.push(env.DB.prepare("UPDATE staff_profiles SET status = ?, updated_at = ?, updated_by = ? WHERE roblox_user_id = ?")
      .bind(definition.status, now, actor.id, userId));
  }
  await env.DB.batch(statements);
  await audit(env, actor, `action.${type}`, userId, `${definition.label} logged for ${profile.roblox_username} from Discord`);
  return json({ ok: true, id }, 201);
});

/** PATCH { externalId, reason }: revoked in Discord, or an appeal was accepted. */
export const onRequestPatch = wrap(async ({ request, env }) => {
  const refused = await refuseUnlessBot(request, env);
  if (refused) return refused;
  const data = await readJson(request);
  const action = await env.DB.prepare(
    "SELECT a.* FROM staff_actions a JOIN discord_links l ON l.action_id = a.id WHERE l.external_id = ?"
  ).bind(clean(data?.externalId, 100)).first();
  if (!action) return json({ ok: false, error: "The portal doesn't have that one." }, 404);
  if (action.status !== "revoked") await revokeAction(env, actorFrom(data), action, clean(data?.reason, 500) || null);
  return json({ ok: true });
});
