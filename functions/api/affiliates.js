export async function onRequestGet({ env }) {
  if (!env.DB) {
    return new Response(JSON.stringify({ ok: false, error: "Affiliate storage is not configured." }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
    });
  }

  const rows = await env.DB.prepare(
    "SELECT id, name, url, description, image_url, sort_order FROM affiliates ORDER BY sort_order, name"
  ).all().catch(() => null);

  return new Response(JSON.stringify({ ok: true, affiliates: rows?.results || [] }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=60, s-maxage=300"
    }
  });
}
