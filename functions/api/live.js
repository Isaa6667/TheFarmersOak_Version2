import { robloxCloud, universeId } from "../_shared/staff.js";
import { reply, PLACE_ID } from "../_shared/site.js";

/**
 * GET /api/live: how busy the pub is right now, for the home page. Counts only, never names.
 * Players come from Roblox's public game API; staff in game and on duty from the live list the game
 * writes to its data store (needs ROBLOX_API_KEY). Cached for a minute.
 */
const STALE_SECONDS = 180;

async function playerCount(env) {
  const response = await fetch(`https://games.roblox.com/v1/games?universeIds=${universeId(env)}`);
  if (!response.ok) return null;
  const game = ((await response.json()).data || [])[0];
  return game ? { playing: Number(game.playing || 0), placeId: String(game.rootPlaceId || PLACE_ID) } : null;
}

async function staffCount(env) {
  if (!env.ROBLOX_API_KEY) return null;
  const store = encodeURIComponent(env.ACTIVITY_DATASTORE || "FarmersOakActivity_v1");
  const data = await robloxCloud(env, `/cloud/v2/universes/${universeId(env)}/data-stores/${store}/entries/live`);
  let value = data?.value;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { value = null; } }
  const now = Date.now() / 1000;
  const staff = new Map();
  let players = 0;
  for (const server of Object.values(value?.servers || {})) {
    if (!server || now - (server.updated || 0) > STALE_SECONDS) continue;
    for (const player of server.players || []) {
      players++;
      if (player.team !== false) staff.set(String(player.id), Boolean(player.duty) || staff.get(String(player.id)) || false);
    }
  }
  return { players, staff: staff.size, onDuty: [...staff.values()].filter(Boolean).length };
}

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default;
  const key = new Request(new URL("/__cache/live", request.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;

  const [game, staff] = await Promise.all([playerCount(env).catch(() => null), staffCount(env).catch(() => null)]);
  if (!game && !staff) return reply({ ok: false, placeId: PLACE_ID }, 200);
  const response = reply({
    ok: true,
    placeId: game?.placeId || PLACE_ID,
    // Roblox's own count is the most complete; the game's list covers it if Roblox cannot be reached.
    players: game ? game.playing : staff.players,
    staff: staff ? staff.staff : null,
    onDuty: staff ? staff.onDuty : null,
    updatedAt: new Date().toISOString()
  }, 200, 60);
  waitUntil(cache.put(key, response.clone()));
  return response;
}
