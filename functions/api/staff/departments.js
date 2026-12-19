import { guard, json, wrap, readJson, clean, cleanColor, cleanUserId, audit, nowIso, hierarchyCheck } from "../../_shared/staff.js";

const SELECT = `SELECT d.*, p.roblox_username AS lead_username, p.display_name AS lead_display_name,
  (SELECT COUNT(*) FROM staff_profiles m WHERE m.department_id = d.id AND m.status != 'terminated') AS member_count
  FROM departments d LEFT JOIN staff_profiles p ON p.roblox_user_id = d.lead_user_id`;

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const rows = await env.DB.prepare(`${SELECT} ORDER BY d.sort_order, d.name`).all();
  return json({ ok: true, canManage: gate.canManage, departments: rows.results || [] });
});

async function readDepartment(env, data) {
  const name = clean(data.name, 50);
  if (name.length < 2) return { error: "Give the department a name." };
  const leadUserId = cleanUserId(data.leadUserId) || null;
  if (leadUserId) {
    const lead = await env.DB.prepare("SELECT roblox_user_id FROM staff_profiles WHERE roblox_user_id = ?").bind(leadUserId).first();
    if (!lead) return { error: "The department lead must be in the staff directory." };
  }
  return {
    name,
    description: clean(data.description, 300, { multiline: true }) || null,
    color: cleanColor(data.color),
    lead_user_id: leadUserId,
    sort_order: Math.max(0, Math.min(Number.parseInt(data.sortOrder, 10) || 0, 9999))
  };
}

const duplicateName = error => /UNIQUE/i.test(String(error?.message || error));

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);
  const department = await readDepartment(env, data);
  if (department.error) return json({ ok: false, error: department.error }, 400);
  if (department.lead_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot assign yourself as department lead." }, 403);
  }
  if (department.lead_user_id) {
    const hierarchy = await hierarchyCheck(env, gate.actor, department.lead_user_id);
    if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);
  }

  const id = `dept-${crypto.randomUUID().slice(0, 8)}`;
  try {
    await env.DB.prepare(
      "INSERT INTO departments (id, name, description, color, lead_user_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, department.name, department.description, department.color, department.lead_user_id, department.sort_order, nowIso()).run();
  } catch (error) {
    if (duplicateName(error)) return json({ ok: false, error: "A department with that name already exists." }, 409);
    throw error;
  }
  await audit(env, gate.actor, "department.created", null, `Created department ${department.name}`);
  return json({ ok: true, id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const existing = id && await env.DB.prepare("SELECT name FROM departments WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Department not found." }, 404);
  const department = await readDepartment(env, data);
  if (department.error) return json({ ok: false, error: department.error }, 400);
  if (department.lead_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot assign yourself as department lead." }, 403);
  }
  if (department.lead_user_id) {
    const hierarchy = await hierarchyCheck(env, gate.actor, department.lead_user_id);
    if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);
  }

  try {
    await env.DB.prepare(
      "UPDATE departments SET name = ?, description = ?, color = ?, lead_user_id = ?, sort_order = ?, updated_at = ? WHERE id = ?"
    ).bind(department.name, department.description, department.color, department.lead_user_id, department.sort_order, nowIso(), id).run();
  } catch (error) {
    if (duplicateName(error)) return json({ ok: false, error: "A department with that name already exists." }, 409);
    throw error;
  }
  await audit(env, gate.actor, "department.updated", null, `Updated department ${department.name}`);
  return json({ ok: true });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const existing = id && await env.DB.prepare("SELECT name FROM departments WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Department not found." }, 404);

  await env.DB.batch([
    env.DB.prepare("UPDATE staff_profiles SET department_id = NULL WHERE department_id = ?").bind(id),
    env.DB.prepare("DELETE FROM departments WHERE id = ?").bind(id)
  ]);
  await audit(env, gate.actor, "department.deleted", null, `Deleted department ${existing.name}; its members are now unassigned`);
  return json({ ok: true });
});
