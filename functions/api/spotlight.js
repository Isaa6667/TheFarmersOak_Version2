import { reply } from "../_shared/site.js";

/** GET /api/spotlight: the current staff member of the month, for the Team page, or null. */
export async function onRequestGet({ env }) {
  if (!env.DB) return reply({ ok: true, spotlight: null });
  const row = await env.DB.prepare("SELECT value FROM portal_state WHERE key = 'staff_of_month'").first().catch(() => null);
  let spotlight = null;
  try { spotlight = row?.value ? JSON.parse(row.value) : null; } catch { spotlight = null; }
  if (spotlight) {
    const { userId, name, role, month, reason } = spotlight;
    spotlight = { userId, name, role, month, reason, avatarUrl: `/api/avatar?user=${encodeURIComponent(userId)}` };
  }
  return reply({ ok: true, spotlight }, 200, 120);
}
