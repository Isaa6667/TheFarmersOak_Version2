import { guard, json, wrap, cleanUserId, MEMBER_SELECT, presentMember } from "../../_shared/staff.js";

/**
 * GET /api/staff/member?user=<id|me>
 * Management can open anyone; other staff can only open their own record, without management notes.
 */
export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;

  const requested = new URL(request.url).searchParams.get("user") || "me";
  const userId = requested === "me" ? gate.actor.id : cleanUserId(requested);
  if (!userId) return json({ ok: false, error: "Invalid request" }, 400);
  if (userId !== gate.actor.id && !gate.canManage) {
    return json({ ok: false, error: "Management access is required to view other staff records." }, 403);
  }

  const [profile, actions, notes, hrRecords] = await Promise.all([
    env.DB.prepare(`${MEMBER_SELECT} WHERE p.roblox_user_id = ?`).bind(userId).first(),
    env.DB.prepare("SELECT * FROM staff_actions WHERE roblox_user_id = ? ORDER BY COALESCE(effective_at, created_at) DESC, created_at DESC LIMIT 200").bind(userId).all(),
    gate.canManage
      ? env.DB.prepare("SELECT * FROM staff_notes WHERE roblox_user_id = ? ORDER BY pinned DESC, created_at DESC LIMIT 200").bind(userId).all()
      : Promise.resolve({ results: [] }),
    env.DB.prepare("SELECT * FROM hr_records WHERE roblox_user_id = ? ORDER BY created_at DESC LIMIT 100").bind(userId).all()
      .catch(() => ({ results: [] }))
  ]);

  return json({
    ok: true,
    userId,
    canManage: gate.canManage,
    profile: profile ? presentMember(profile, gate.canManage) : null,
    actions: actions.results || [],
    notes: notes.results || [],
    hrRecords: hrRecords.results || []
  });
});
