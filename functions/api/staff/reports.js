import { guard, json, wrap, ukToday } from "../../_shared/staff.js";

/**
 * GET /api/staff/reports  management: staffing, conduct, leave and rota figures for the Reports page.
 * Game activity against the weekly target is worked out in the browser from /api/staff/activity.
 */

const MONTHS = 6;
const DISCIPLINE = ["verbal_warning", "warning", "strike", "suspension", "termination"];
const POSITIVE = ["promotion", "commendation", "training"];

function monthKeys() {
  const keys = [];
  const now = new Date();
  for (let i = MONTHS - 1; i >= 0; i--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(date.toISOString().slice(0, 7));
  }
  return keys;
}

const rows = result => result?.results || [];
const safe = promise => promise.catch(() => ({ results: [] }));

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;

  const months = monthKeys();
  const since = `${months[0]}-01`;
  const today = ukToday();
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  const db = env.DB;

  const [status, departments, ranks, actions, notes, joins, leaves, onLeave, upcomingLeave, shifts, hosts, signups, warned, bans] = await Promise.all([
    db.prepare("SELECT status, COUNT(*) AS count FROM staff_profiles GROUP BY status").all(),
    db.prepare(`SELECT COALESCE(d.name, 'No department') AS name, COALESCE(d.color, '#8a7d66') AS color, COUNT(*) AS count
                FROM staff_profiles p LEFT JOIN departments d ON d.id = p.department_id
                WHERE p.status != 'terminated' AND COALESCE(p.group_rank, 1) > 0 GROUP BY d.id ORDER BY count DESC`).all(),
    db.prepare(`SELECT COALESCE(group_role, 'Unknown') AS name, MAX(COALESCE(group_rank, 0)) AS rank, COUNT(*) AS count
                FROM staff_profiles WHERE status != 'terminated' AND COALESCE(group_rank, 1) > 0 GROUP BY group_role ORDER BY rank DESC`).all(),
    db.prepare(`SELECT substr(COALESCE(effective_at, created_at), 1, 7) AS month, action_type, COUNT(*) AS count
                FROM staff_actions WHERE COALESCE(effective_at, created_at) >= ? AND status NOT IN ('rejected', 'pending_approval')
                GROUP BY month, action_type`).bind(since).all(),
    db.prepare(`SELECT substr(created_at, 1, 7) AS month, category, COUNT(*) AS count FROM staff_notes
                WHERE created_at >= ? GROUP BY month, category`).bind(since).all(),
    db.prepare(`SELECT substr(COALESCE(joined_at, created_at), 1, 7) AS month, COUNT(*) AS count FROM staff_profiles
                WHERE COALESCE(joined_at, created_at) >= ? GROUP BY month`).bind(since).all(),
    safe(db.prepare(`SELECT substr(starts_on, 1, 7) AS month, status, COUNT(*) AS count FROM leave_requests
                WHERE starts_on >= ? GROUP BY month, status`).bind(since).all()),
    safe(db.prepare(`SELECT COUNT(*) AS count FROM leave_requests WHERE status = 'approved' AND starts_on <= ? AND ends_on >= ?`).bind(today, today).all()),
    safe(db.prepare(`SELECT l.starts_on, l.ends_on, COALESCE(p.display_name, p.roblox_username, l.username) AS name, l.roblox_user_id
                FROM leave_requests l LEFT JOIN staff_profiles p ON p.roblox_user_id = l.roblox_user_id
                WHERE l.status = 'approved' AND l.ends_on >= ? ORDER BY l.starts_on LIMIT 10`).bind(today).all()),
    safe(db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
                SUM(CASE WHEN host_id IS NULL AND status != 'cancelled' THEN 1 ELSE 0 END) AS unhosted
                FROM shifts WHERE starts_at >= ? AND starts_at <= ?`).bind(monthAgo, new Date().toISOString()).all()),
    safe(db.prepare(`SELECT host_id AS userId, host_name AS name, COUNT(*) AS count FROM shifts
                WHERE host_id IS NOT NULL AND status != 'cancelled' AND starts_at >= ? GROUP BY host_id ORDER BY count DESC LIMIT 8`).bind(monthAgo).all()),
    safe(db.prepare(`SELECT s.roblox_user_id AS userId, COALESCE(p.display_name, p.roblox_username, s.username) AS name, COUNT(*) AS count
                FROM shift_signups s JOIN shifts sh ON sh.id = s.shift_id LEFT JOIN staff_profiles p ON p.roblox_user_id = s.roblox_user_id
                WHERE sh.starts_at >= ? AND sh.status != 'cancelled' GROUP BY s.roblox_user_id ORDER BY count DESC LIMIT 8`).bind(monthAgo).all()),
    db.prepare(`SELECT a.roblox_user_id AS userId, COALESCE(p.display_name, p.roblox_username) AS name, COUNT(*) AS count
                FROM staff_actions a LEFT JOIN staff_profiles p ON p.roblox_user_id = a.roblox_user_id
                WHERE a.status = 'active' AND a.action_type IN ('verbal_warning', 'warning', 'strike')
                GROUP BY a.roblox_user_id ORDER BY count DESC LIMIT 8`).all(),
    safe(db.prepare(`SELECT substr(created_at, 1, 7) AS month, action, COUNT(*) AS count FROM game_moderation
                WHERE created_at >= ? GROUP BY month, action`).bind(since).all())
  ]);

  const perMonth = months.map(month => ({ month, discipline: 0, positive: 0, other: 0, notes: 0, disciplinaryNotes: 0, joined: 0, leave: 0, bans: 0 }));
  const slot = month => perMonth.find(item => item.month === month);
  for (const row of rows(actions)) {
    const item = slot(row.month);
    if (!item) continue;
    if (DISCIPLINE.includes(row.action_type)) item.discipline += row.count;
    else if (POSITIVE.includes(row.action_type)) item.positive += row.count;
    else item.other += row.count;
  }
  for (const row of rows(notes)) {
    const item = slot(row.month);
    if (!item) continue;
    item.notes += row.count;
    if (row.category === "disciplinary") item.disciplinaryNotes += row.count;
  }
  for (const row of rows(joins)) { const item = slot(row.month); if (item) item.joined += row.count; }
  for (const row of rows(leaves)) { const item = slot(row.month); if (item && row.status === "approved") item.leave += row.count; }
  for (const row of rows(bans)) { const item = slot(row.month); if (item && row.action === "ban") item.bans += row.count; }

  const actionTypes = {};
  for (const row of rows(actions)) actionTypes[row.action_type] = (actionTypes[row.action_type] || 0) + row.count;

  return json({
    ok: true,
    generatedAt: new Date().toISOString(),
    status: Object.fromEntries(rows(status).map(row => [row.status, row.count])),
    departments: rows(departments),
    ranks: rows(ranks),
    perMonth,
    actionTypes,
    leave: { onLeaveNow: rows(onLeave)[0]?.count || 0, upcoming: rows(upcomingLeave) },
    rota: { ...(rows(shifts)[0] || { total: 0, cancelled: 0, unhosted: 0 }), hosts: rows(hosts), signups: rows(signups) },
    warned: rows(warned)
  });
});
