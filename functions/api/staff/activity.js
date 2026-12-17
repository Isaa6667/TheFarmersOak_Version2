import { requireStaff, json } from "../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const result = await requireStaff(request, env);
  if (result.error) return json({ ok: false, error: result.error }, result.status);
  if (!env.BOT_API_BASE) return json({ ok: true, configured: false, records: [] });
  const url = new URL(request.url);
  const botUrl = `${env.BOT_API_BASE.replace(/\/$/, "")}/activity${url.search}`;
  const response = await fetch(botUrl, { headers: env.BOT_API_TOKEN ? { Authorization: `Bearer ${env.BOT_API_TOKEN}` } : {} });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return json({ ok: false, error: "The bot activity service is unavailable." }, 502);
  return json({ ok: true, configured: true, ...body });
}
