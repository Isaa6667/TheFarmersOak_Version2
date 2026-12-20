import { guard, json, wrap, robloxCloud, RobloxCloudError, avatarUrl } from "../../_shared/staff.js";

/*
 * Staff activity straight from the game's Roblox data stores: the same data the Discord bot's /activity reads.
 * The game (ServerScriptService.ActivityTracker) writes, in data store FarmersOakActivity_v1:
 *   index   { ids: [userId, ...] }                         everyone tracked
 *   u_<id>  { userId, name, rank, role, firstSeen, lastSeen, shifts, sessions,
 *             total: { game, duty }, days: { "YYYY-MM-DD": { g, d, sh, s, h: { hour: secs } } } }
 *   live    { servers: { <jobId>: { updated, players: [{ id, name, rank, role, team, duty }] } } }
 * Needs ROBLOX_API_KEY with universe-datastores.objects:read on that data store.
 */

const MAX_PEOPLE = 44;     // Cloudflare's free plan allows 50 subrequests per request
const CACHE_SECONDS = 60;
const LIVE_STALE = 180;    // seconds: a server's live list older than this is ignored
const HISTORY_DAYS = 182;  // day-by-day figures sent to the portal: 26 weeks, for the heatmaps and comparisons

const ukDate = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

function daysBack(count) {
  const out = [];
  const now = Date.now();
  for (let i = count - 1; i >= 0; i--) out.push(ukDate(new Date(now - i * 86400000)));
  return out;
}

async function readEntry(env, store, key) {
  const universe = env.ROBLOX_UNIVERSE_ID || "10774935156";
  const data = await robloxCloud(env,
    `/cloud/v2/universes/${universe}/data-stores/${encodeURIComponent(store)}/entries/${encodeURIComponent(key)}`);
  if (!data || data.state === "DELETED") return null;
  let value = data.value;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  return value && typeof value === "object" ? value : null;
}

function summarise(record, since, until = null) {
  const out = { game: 0, duty: 0, shifts: 0, sessions: 0, daysActive: 0 };
  for (const [day, bucket] of Object.entries(record.days || {})) {
    if (since && day < since) continue;
    if (until && day > until) continue;
    out.game += bucket.g || 0;
    out.duty += bucket.d || 0;
    out.shifts += bucket.sh || 0;
    out.sessions += bucket.s || 0;
    if ((bucket.g || 0) > 0) out.daysActive++;
  }
  return out;
}

async function buildActivity(env) {
  const store = env.ACTIVITY_DATASTORE || "FarmersOakActivity_v1";
  const [index, live] = await Promise.all([readEntry(env, store, "index"), readEntry(env, store, "live")]);
  const ids = [...new Set((index?.ids || []).map(String))];
  const shownIds = ids.slice(0, MAX_PEOPLE);

  const records = (await Promise.all(shownIds.map(id => readEntry(env, store, `u_${id}`).catch(() => null))))
    .filter(record => record?.userId);

  const days = daysBack(HISTORY_DAYS);
  // ago(0) is today. The last 7 days are ago(6) to ago(0); the 7 before that are ago(13) to ago(7).
  const ago = count => days[days.length - 1 - count];
  const daily = Object.fromEntries(days.map(day => [day, { game: 0, duty: 0, shifts: 0, sessions: 0, people: 0, h: {} }]));
  let trackingSince = null;

  const people = records.map(record => {
    const history = {};
    for (const [day, bucket] of Object.entries(record.days || {})) {
      if (!bucket || typeof bucket !== "object") continue;
      if (!trackingSince || day < trackingSince) trackingSince = day;
      const team = daily[day];
      if (!team) continue;
      const entry = { g: Math.round(bucket.g || 0), d: Math.round(bucket.d || 0), sh: bucket.sh || 0, s: bucket.s || 0, h: {} };
      for (const [hour, secs] of Object.entries(bucket.h || {})) {
        if (!/^\d+$/.test(hour) || Number(hour) > 23) continue;
        const key = Number(hour);
        entry.h[key] = Math.round(secs || 0);
        team.h[key] = (team.h[key] || 0) + entry.h[key];
      }
      team.game += entry.g;
      team.duty += entry.d;
      team.shifts += entry.sh;
      team.sessions += entry.s;
      if (entry.g > 0) team.people++;
      history[day] = entry;
    }
    const all = summarise(record, null);
    return {
      userId: String(record.userId),
      name: record.name || String(record.userId),
      rank: Number(record.rank || 0),
      role: record.role || "",
      firstSeen: record.firstSeen || null,
      lastSeen: record.lastSeen || null,
      avatarUrl: avatarUrl(record.userId),
      days: history,
      week: summarise(record, ago(6)),
      prevWeek: summarise(record, ago(13), ago(7)),
      month: summarise(record, ago(29)),
      prevMonth: summarise(record, ago(59), ago(30)),
      quarter: summarise(record, ago(89)),
      prevQuarter: summarise(record, ago(179), ago(90)),
      all: {
        ...all,
        game: Math.max(all.game, record.total?.game || 0),
        duty: Math.max(all.duty, record.total?.duty || 0),
        shifts: Math.max(all.shifts, record.shifts || 0),
        sessions: Math.max(all.sessions, record.sessions || 0)
      }
    };
  });

  const nowSeconds = Date.now() / 1000;
  const inGame = new Map();
  for (const server of Object.values(live?.servers || {})) {
    if (!server || nowSeconds - (server.updated || 0) > LIVE_STALE) continue;
    for (const player of server.players || []) {
      inGame.set(String(player.id), {
        userId: String(player.id),
        name: player.name || String(player.id),
        rank: Number(player.rank || 0),
        role: player.role || "",
        team: player.team !== false,
        duty: Boolean(player.duty),
        avatarUrl: avatarUrl(player.id)
      });
    }
  }

  return {
    ok: true,
    configured: true,
    generatedAt: new Date().toISOString(),
    tracked: ids.length,
    truncated: ids.length > shownIds.length,
    people: people.sort((a, b) => b.week.game - a.week.game || b.rank - a.rank),
    live: [...inGame.values()].sort((a, b) => Number(b.duty) - Number(a.duty) || b.rank - a.rank),
    trackingSince,
    daily: Object.entries(daily).map(([day, totals]) => ({ day, ...totals }))
  };
}

/** Day-by-day history of other people is for management only. Everyone gets their own, and the team totals. */
const forViewer = (body, gate) => gate.canManage || !body.people ? body : {
  ...body,
  people: body.people.map(({ days, ...person }) => person.userId === gate.actor.id ? { ...person, days } : person)
};

export const onRequestGet = wrap(async ({ request, env }) => {
  const gate = await guard(request, env);
  if (gate.response) return gate.response;
  if (!env.ROBLOX_API_KEY) {
    return json({ ok: true, configured: false, error: "ROBLOX_API_KEY is not set in Cloudflare Pages yet." });
  }

  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  const cache = caches.default;
  const cacheKey = new Request(new URL("/__cache/staff-activity-v2", request.url).toString());
  if (!fresh) {
    const hit = await cache.match(cacheKey);
    if (hit) return json(forViewer(await hit.json(), gate));
  }

  let body;
  try {
    body = await buildActivity(env);
  } catch (error) {
    if (error instanceof RobloxCloudError) return json({ ok: false, configured: true, error: error.message }, 502);
    throw error;
  }
  await cache.put(cacheKey, new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${CACHE_SECONDS}` }
  }));
  return json(forViewer(body, gate));
});
