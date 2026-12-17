import { audit, nowIso, ACTION_TYPES } from "./staff.js";

/** Marks an action revoked. Revoking leave or a suspension puts the member back to "active". */
export async function revokeAction(env, actor, action, reason) {
  const now = nowIso();
  const statements = [env.DB.prepare(
    "UPDATE staff_actions SET status = 'revoked', revoked_by = ?, revoked_by_name = ?, revoked_at = ?, revoke_reason = ? WHERE id = ?"
  ).bind(actor.id, actor.name, now, reason, action.id)];

  const appliedStatus = ACTION_TYPES[action.action_type]?.status;
  if (appliedStatus && appliedStatus !== "active") {
    statements.push(env.DB.prepare(
      "UPDATE staff_profiles SET status = 'active', updated_at = ?, updated_by = ? WHERE roblox_user_id = ? AND status = ?"
    ).bind(now, actor.id, action.roblox_user_id, appliedStatus));
  }
  await env.DB.batch(statements);

  const label = ACTION_TYPES[action.action_type]?.label || action.action_type;
  await audit(env, actor, "action.revoked", action.roblox_user_id, `Revoked ${label.toLowerCase()}${reason ? `: ${reason}` : ""}`);
}

let tablesReady = false;

/** Makes the Discord tables if they aren't there yet. The same as migrations/0005_discord_bot.sql. */
export async function ensureDiscordTables(env) {
  if (tablesReady) return;
  await env.DB.batch([
    `CREATE TABLE IF NOT EXISTS discord_events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, action_id TEXT NOT NULL,
      created_at TEXT NOT NULL, delivered_at TEXT, dm_sent INTEGER)`,
    "CREATE INDEX IF NOT EXISTS idx_discord_events_waiting ON discord_events(delivered_at, created_at)",
    `CREATE TABLE IF NOT EXISTS discord_links (external_id TEXT PRIMARY KEY, action_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL)`
  ].map(sql => env.DB.prepare(sql)));
  tablesReady = true;
}

/** Queues an action for the Discord bot. Never fails the request: the action itself is already saved. */
export async function queueDiscord(env, kind, actionId) {
  try {
    await ensureDiscordTables(env);
    await env.DB.prepare("INSERT INTO discord_events (id, kind, action_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), kind, actionId, nowIso()).run();
  } catch (error) {
    console.error("Could not queue the action for Discord", String(error));
  }
}
