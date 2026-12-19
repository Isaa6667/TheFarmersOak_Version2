import { guard, json, wrap, readJson, clean, audit, nowIso } from "../../_shared/staff.js";

/**
 * Staff documents: links to the handbook, policies and forms, grouped by category.
 * GET for all staff; POST / PATCH / DELETE for management.
 */

function cleanUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "https:" ? url.toString().slice(0, 500) : "";
  } catch {
    return "";
  }
}

function fields(data) {
  const title = clean(data.title, 100);
  const url = cleanUrl(data.url);
  const category = clean(data.category, 60) || "General";
  if (!title) return { error: "Give the document a title." };
  if (!url) return { error: "Give a full https:// link to the document." };
  return {
    title, url, category,
    description: clean(data.description, 400, { multiline: true }) || null,
    sortOrder: Math.min(Math.max(Math.round(Number(data.sortOrder) || 0), 0), 9999)
  };
}

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const rows = await env.DB.prepare("SELECT * FROM documents ORDER BY sort_order, title").all();
  return json({ ok: true, canManage: gate.canManage, documents: rows.results || [] });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);
  const doc = fields(data);
  if (doc.error) return json({ ok: false, error: doc.error }, 400);
  if (!doc.sortOrder) {
    const last = await env.DB.prepare("SELECT MAX(sort_order) AS top FROM documents").first();
    doc.sortOrder = Number(last?.top || 0) + 10;
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO documents (id, category, title, url, description, sort_order, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, doc.category, doc.title, doc.url, doc.description, doc.sortOrder, gate.actor.id, nowIso()).run();
  await audit(env, gate.actor, "document.added", null, `Added the document "${doc.title}" to ${doc.category}`);
  return json({ ok: true, id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const existing = id && await env.DB.prepare("SELECT * FROM documents WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Document not found." }, 404);
  const doc = fields({
    title: existing.title, url: existing.url, category: existing.category,
    description: existing.description, sortOrder: existing.sort_order, ...data
  });
  if (doc.error) return json({ ok: false, error: doc.error }, 400);
  await env.DB.prepare(
    "UPDATE documents SET category = ?, title = ?, url = ?, description = ?, sort_order = ?, updated_at = ? WHERE id = ?"
  ).bind(doc.category, doc.title, doc.url, doc.description, doc.sortOrder, nowIso(), id).run();
  await audit(env, gate.actor, "document.updated", null, `Edited the document "${doc.title}"`);
  return json({ ok: true });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const existing = id && await env.DB.prepare("SELECT title FROM documents WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Document not found." }, 404);
  await env.DB.prepare("DELETE FROM documents WHERE id = ?").bind(id).run();
  await audit(env, gate.actor, "document.deleted", null, `Removed the document "${existing.title}"`);
  return json({ ok: true });
});
