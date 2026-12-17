import { requireStaff, json } from "../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const result = await requireStaff(request, env);
  if (result.error) return json({ ok: false, error: result.error }, result.status);
  if (!env.DB) return json({ ok: false, error: "HR storage is not configured." }, 500);
  const url = new URL(request.url);
  const robloxUserId = url.searchParams.get("user") || result.session.sub;
  const records = await env.DB.prepare("SELECT * FROM hr_records WHERE roblox_user_id = ? ORDER BY created_at DESC LIMIT 100")
    .bind(robloxUserId).all();
  return json({ ok: true, records: records.results || [] });
}
