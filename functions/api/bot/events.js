import { json, wrap, readJson, nowIso, ACTION_TYPES, bloxlinkConfigured, bloxlinkDiscord, saveDiscordStatement } from "../../_shared/staff.js";
import { refuseUnlessBot } from "../../_shared/bot.js";

const MAX_AGE_DAYS = 3; // a bot that was off for longer doesn't DM people about old news

/** GET /api/bot/events: portal actions the bot hasn't dealt with yet, oldest first. */
export const onRequestGet = wrap(async ({ request, env }) => {
  const refused = await refuseUnlessBot(request, env);
  if (refused) return refused;
  const since = new Date(Date.now() - MAX_AGE_DAYS * 86400000).toISOString();
  const rows = (await env.DB.prepare(
    `SELECT e.id AS event_id, e.kind, a.*, p.roblox_username, p.display_name, p.discord_id, l.external_id
     FROM discord_events e
     JOIN staff_actions a ON a.id = e.action_id
     LEFT JOIN staff_profiles p ON p.roblox_user_id = a.roblox_user_id
     LEFT JOIN discord_links l ON l.action_id = a.id
     WHERE e.delivered_at IS NULL AND e.created_at > ?
     ORDER BY e.created_at, e.rowid LIMIT 10`
  ).bind(since).all()).results || [];

  const events = [];
  for (const row of rows) {
    let discordId = row.discord_id;
    if (!discordId && bloxlinkConfigured(env)) {
      try {
        const found = await bloxlinkDiscord(env, row.roblox_user_id);
        if (found.found) {
          discordId = found.discordId;
          await saveDiscordStatement(env, row.roblox_user_id, found).run();
        }
      } catch (error) {
        console.error("Bloxlink lookup failed", String(error));
      }
    }
    events.push({
      id: row.event_id,
      kind: row.kind,
      type: row.action_type,
      label: ACTION_TYPES[row.action_type]?.label || row.action_type,
      discipline: Boolean(ACTION_TYPES[row.action_type]?.discipline),
      details: row.details,
      effectiveAt: row.effective_at,
      expiresAt: row.expires_at,
      by: row.kind === "revoked" ? row.revoked_by_name : row.created_by_name,
      revokeReason: row.revoke_reason,
      robloxUserId: row.roblox_user_id,
      robloxUsername: row.roblox_username,
      discordId: /^\d{15,21}$/.test(discordId || "") ? discordId : null,
      externalId: row.external_id
    });
  }
  return json({ ok: true, events });
});

/** POST { id, dmSent }: the bot has dealt with this one. */
export const onRequestPost = wrap(async ({ request, env }) => {
  const refused = await refuseUnlessBot(request, env);
  if (refused) return refused;
  const data = await readJson(request);
  await env.DB.prepare("UPDATE discord_events SET delivered_at = ?, dm_sent = ? WHERE id = ? AND delivered_at IS NULL")
    .bind(nowIso(), data?.dmSent ? 1 : 0, String(data?.id || "")).run();
  return json({ ok: true });
});
