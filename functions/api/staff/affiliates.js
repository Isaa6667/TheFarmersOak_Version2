import { guard, json, wrap, readJson, clean, audit, nowIso } from "../../_shared/staff.js";

function cleanUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return ["http:", "https:"].includes(url.protocol) ? url.toString().slice(0, 500) : "";
  } catch {
    return "";
  }
}

async function canEditAffiliates(gate, env) {
  if (gate.canManage) return true;
  const profile = await env.DB.prepare(`
    SELECT d.name AS department_name
    FROM staff_profiles p
    LEFT JOIN departments d ON d.id = p.department_id
    WHERE p.roblox_user_id = ?
  `).bind(gate.actor.id).first();
  return String(profile?.department_name || "").trim().toLowerCase() === "public relations";
}

function fields(data) {
  const name = clean(data.name, 100);
  const url = cleanUrl(data.url);
  if (!name) return { error: "Give the affiliate a name." };
  const links = Array.isArray(data.links) ? data.links.map(link => ({
    label: clean(link?.label, 40),
    url: cleanUrl(link?.url)
  })).filter(link => link.label && link.url).slice(0, 12) : [];
  return {
    name,
    url,
    description: clean(data.description, 2000, { multiline: true }) || null,
    imageUrl: cleanUrl(data.imageUrl),
    bannerUrl: cleanUrl(data.bannerUrl),
    discordUrl: cleanUrl(data.discordUrl),
    robloxUrl: cleanUrl(data.robloxUrl),
    tiktokUrl: cleanUrl(data.tiktokUrl),
    links,
    sortOrder: Math.min(Math.max(Math.round(Number(data.sortOrder) || 0), 0), 9999)
  };
}

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  const canEdit = await canEditAffiliates(gate, env);
  const rows = await env.DB.prepare("SELECT * FROM affiliates ORDER BY sort_order, name").all();
  return json({ ok: true, canEdit, affiliates: rows.results || [] });
});

export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  if (!(await canEditAffiliates(gate, env))) return json({ ok: false, error: "Public Relations or management access is required." }, 403);
  const data = await readJson(request);
  if (!data) return json({ ok: false, error: "Invalid request" }, 400);
  const affiliate = fields(data);
  if (affiliate.error) return json({ ok: false, error: affiliate.error }, 400);
  if (!affiliate.sortOrder) {
    const last = await env.DB.prepare("SELECT MAX(sort_order) AS top FROM affiliates").first();
    affiliate.sortOrder = Number(last?.top || 0) + 10;
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO affiliates (id, name, url, description, image_url, banner_url, discord_url, roblox_url, tiktok_url, links_json, sort_order, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, affiliate.name, affiliate.url || affiliate.links[0]?.url || "", affiliate.description, affiliate.imageUrl || null, affiliate.bannerUrl || null, affiliate.discordUrl || null, affiliate.robloxUrl || null, affiliate.tiktokUrl || null, JSON.stringify(affiliate.links), affiliate.sortOrder, gate.actor.id, nowIso()).run();
  await audit(env, gate.actor, "affiliate.added", id, `Added affiliate "${affiliate.name}"`);
  return json({ ok: true, id }, 201);
});

export const onRequestPatch = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  if (!(await canEditAffiliates(gate, env))) return json({ ok: false, error: "Public Relations or management access is required." }, 403);
  const data = await readJson(request);
  const id = clean(data?.id, 64);
  const existing = id && await env.DB.prepare("SELECT * FROM affiliates WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Affiliate not found." }, 404);
  let existingLinks = [];
  try { existingLinks = JSON.parse(existing.links_json || "[]"); } catch { existingLinks = []; }
  const affiliate = fields({ name: existing.name, url: existing.url, description: existing.description, imageUrl: existing.image_url, bannerUrl: existing.banner_url, discordUrl: existing.discord_url, robloxUrl: existing.roblox_url, tiktokUrl: existing.tiktok_url, links: existingLinks, sortOrder: existing.sort_order, ...data });
  if (affiliate.error) return json({ ok: false, error: affiliate.error }, 400);
  await env.DB.prepare(
    "UPDATE affiliates SET name = ?, url = ?, description = ?, image_url = ?, banner_url = ?, discord_url = ?, roblox_url = ?, tiktok_url = ?, links_json = ?, sort_order = ?, updated_at = ? WHERE id = ?"
  ).bind(affiliate.name, affiliate.url || affiliate.links[0]?.url || "", affiliate.description, affiliate.imageUrl || null, affiliate.bannerUrl || null, affiliate.discordUrl || null, affiliate.robloxUrl || null, affiliate.tiktokUrl || null, JSON.stringify(affiliate.links), affiliate.sortOrder, nowIso(), id).run();
  await audit(env, gate.actor, "affiliate.updated", id, `Edited affiliate "${affiliate.name}"`);
  return json({ ok: true });
});

export const onRequestDelete = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  if (!(await canEditAffiliates(gate, env))) return json({ ok: false, error: "Public Relations or management access is required." }, 403);
  const id = clean(new URL(request.url).searchParams.get("id"), 64);
  const existing = id && await env.DB.prepare("SELECT name FROM affiliates WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Affiliate not found." }, 404);
  await env.DB.prepare("DELETE FROM affiliates WHERE id = ?").bind(id).run();
  await audit(env, gate.actor, "affiliate.deleted", id, `Removed affiliate "${existing.name}"`);
  return json({ ok: true });
});
