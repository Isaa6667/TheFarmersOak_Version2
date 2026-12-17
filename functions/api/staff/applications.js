import { requireStaff, json } from "../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const result = await requireStaff(request, env);
  if (result.error) return json({ ok: false, error: result.error }, result.status);
  if (!env.DB) return json({ ok: false, error: "Application storage is not configured." }, 500);
  const applications = await env.DB.prepare("SELECT * FROM applications ORDER BY created_at DESC LIMIT 100").all();
  return json({ ok: true, applications: applications.results || [] });
}

export async function onRequestPatch({ request, env }) {
  const result = await requireStaff(request, env);
  if (result.error) return json({ ok: false, error: result.error }, result.status);
  if (!env.DB) return json({ ok: false, error: "Application storage is not configured." }, 500);
  let data;
  try { data = await request.json(); } catch { return json({ ok: false, error: "Invalid request" }, 400); }
  const id = String(data.id || "").slice(0, 36);
  const status = ["pending", "accepted", "rejected"].includes(data.status) ? data.status : "pending";
  const note = String(data.note || "").trim().slice(0, 1000);
  await env.DB.prepare("UPDATE applications SET status = ?, review_note = ?, reviewed_by = ?, updated_at = ? WHERE id = ?")
    .bind(status, note, result.session.sub, new Date().toISOString(), id).run();
  return json({ ok: true });
}
