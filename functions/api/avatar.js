/**
 * GET /api/avatar?user=<robloxUserId> — redirects to that user's current Roblox headshot.
 * Roblox retired the old www.roblox.com/headshot-thumbnail URLs, and headshot image URLs now expire,
 * so pages point here instead. Tries the public thumbnails API, then Open Cloud (ROBLOX_API_KEY),
 * and falls back to the pub logo. Results are cached for a day.
 */
const DAY = 86400;

function redirect(location, maxAge) {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": `public, max-age=${maxAge}` }
  });
}

async function fromThumbnails(userId) {
  try {
    const response = await fetch(
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=false`);
    if (!response.ok) return null;
    const item = ((await response.json()).data || [])[0];
    return item?.state === "Completed" && item.imageUrl ? item.imageUrl : null;
  } catch {
    return null;
  }
}

async function fromOpenCloud(env, userId) {
  if (!env.ROBLOX_API_KEY) return null;
  try {
    const response = await fetch(
      `https://apis.roblox.com/cloud/v2/users/${userId}:generateThumbnail?size=150&format=PNG&shape=SQUARE`,
      { headers: { "x-api-key": env.ROBLOX_API_KEY } });
    if (!response.ok) return null;
    const operation = await response.json();
    return operation?.done ? operation.response?.imageUri || null : null;
  } catch {
    return null;
  }
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const fallback = `${url.origin}/images/logo.png`;
  const userId = (url.searchParams.get("user") || "").trim();
  if (!/^\d{1,20}$/.test(userId)) return redirect(fallback, DAY);

  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/__cache/avatar/${userId}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    const location = await cached.text();
    if (location) return redirect(location, DAY);
  }

  const image = await fromThumbnails(userId) || await fromOpenCloud(env, userId);
  if (!image) return redirect(fallback, 300); // try again in a few minutes

  waitUntil(cache.put(cacheKey, new Response(image, { headers: { "Cache-Control": `max-age=${DAY}` } })));
  return redirect(image, DAY);
}
