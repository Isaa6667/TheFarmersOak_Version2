import { guard, json, wrap } from "../../_shared/staff.js";

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 100, 1), 300);
  const rows = await env.DB.prepare(
    `SELECT l.*, p.roblox_username AS target_username FROM audit_log l
     LEFT JOIN staff_profiles p ON p.roblox_user_id = l.target_id
     ORDER BY l.created_at DESC LIMIT ?`
  ).bind(limit).all();
  return json({ ok: true, entries: rows.results || [] });
});
