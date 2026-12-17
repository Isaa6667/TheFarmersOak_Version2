import { requireStaff, json } from "../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const result = await requireStaff(request, env);
  if (result.error) return json({ ok: false, error: result.error }, result.status);
  return json({
    ok: true,
    user: result.session,
    role: result.role,
    canManage: result.role === "management",
    rank: result.rank ?? null,
    groupRole: result.groupRole || (result.role === "management" ? "Management" : "Staff")
  });
}
