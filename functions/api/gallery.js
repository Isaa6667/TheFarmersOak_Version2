import { ensureSiteTables, reply } from "../_shared/site.js";

/**
 * GET /api/gallery            the photos, in order (no image data).
 * GET /api/gallery?image=<id>  one photo. Photos never change once added, so they are cached for a long time.
 */
export async function onRequestGet({ request, env }) {
  if (!env.DB) return reply({ ok: true, photos: [] });
  await ensureSiteTables(env);
  const id = new URL(request.url).searchParams.get("image");
  if (id) {
    const row = await env.DB.prepare("SELECT image, mime FROM gallery WHERE id = ?").bind(id).first();
    if (!row) return new Response("Not found", { status: 404 });
    const bytes = Uint8Array.from(atob(row.image), char => char.charCodeAt(0));
    return new Response(bytes, { headers: { "Content-Type": row.mime, "Cache-Control": "public, max-age=31536000, immutable" } });
  }
  const rows = await env.DB.prepare("SELECT id, caption, width, height FROM gallery ORDER BY sort_order, created_at DESC").all();
  return reply({ ok: true, photos: (rows.results || []).map(photo => ({ ...photo, url: `/api/gallery?image=${encodeURIComponent(photo.id)}` })) }, 200, 120);
}
