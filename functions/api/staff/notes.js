import { guard, json, wrap, readJson, clean, cleanUserId, audit, nowIso, NOTE_CATEGORIES, hierarchyCheck } from "../../_shared/staff.js";

const category = value => NOTE_CATEGORIES.includes(value) ? value : "general";

// Management-only notes attached to a staff member. Staff never see notes about themselves.

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const userId = cleanUserId(data?.userId);
  const body = clean(data?.body, 4000, { multiline: true });
  if (!userId || body.length < 2) return json({ ok: false, error: "Write a note first." }, 400);
  if (userId === gate.actor.id) {
    return json({ ok: false, error: "You cannot add notes to your own record." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, userId);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  const profile = await env.DB.prepare("SELECT roblox_username FROM staff_profiles WHERE roblox_user_id = ?").bind(userId).first();
  if (!profile) return json({ ok: false, error: "Staff member not found." }, 404);

  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO staff_notes (id, roblox_user_id, body, category, pinned, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, userId, body, category(data.category), data.pinned ? 1 : 0, gate.actor.id, gate.actor.name, nowIso()).run();

  await audit(env, gate.actor, "note.added", userId,
    `Added a ${category(data.category).replace("_", "-")} note to ${profile.roblox_username}`);
  return json({ ok: true, id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const note = id && await env.DB.prepare("SELECT * FROM staff_notes WHERE id = ?").bind(id).first();
  if (!note) return json({ ok: false, error: "Note not found." }, 404);
  if (note.roblox_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot manage notes on your own record." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, note.roblox_user_id);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  const pinned = "pinned" in data ? (data.pinned ? 1 : 0) : note.pinned;
  let body = note.body;
  if ("body" in data) {
    if (note.created_by !== gate.actor.id) return json({ ok: false, error: "Only the author can edit a note." }, 403);
    body = clean(data.body, 4000, { multiline: true });
    if (body.length < 2) return json({ ok: false, error: "A note cannot be empty." }, 400);
  }

  const newCategory = "category" in data ? category(data.category) : note.category;
  await env.DB.prepare("UPDATE staff_notes SET body = ?, pinned = ?, category = ?, updated_at = ? WHERE id = ?")
    .bind(body, pinned, newCategory, nowIso(), id).run();
  const what = body !== note.body ? "Edited" : newCategory !== note.category ? "Recategorised" : pinned ? "Pinned" : "Unpinned";
  await audit(env, gate.actor, "note.updated", note.roblox_user_id, `${what} a note`);
  return json({ ok: true });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const note = id && await env.DB.prepare("SELECT roblox_user_id FROM staff_notes WHERE id = ?").bind(id).first();
  if (!note) return json({ ok: false, error: "Note not found." }, 404);
  if (note.roblox_user_id === gate.actor.id) {
    return json({ ok: false, error: "You cannot manage notes on your own record." }, 403);
  }
  const hierarchy = await hierarchyCheck(env, gate.actor, note.roblox_user_id);
  if (!hierarchy.ok) return json({ ok: false, error: hierarchy.error }, 403);

  await env.DB.prepare("DELETE FROM staff_notes WHERE id = ?").bind(id).run();
  await audit(env, gate.actor, "note.deleted", note.roblox_user_id, "Deleted a note");
  return json({ ok: true });
});
