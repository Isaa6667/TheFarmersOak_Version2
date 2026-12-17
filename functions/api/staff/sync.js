import { guard, json, wrap } from "../../_shared/staff.js";
import { claimSync, syncDirectory, lastSyncResult } from "../../_shared/sync.js";

/**
 * POST /api/staff/sync — management can force a sync now. The directory also syncs itself
 * automatically (see directory.js), so this is only needed to pick up a rank change immediately.
 */
export const onRequestPost = wrap(async ({ request, env }) => {
  const gate = await guard(request, env, { management: true });
  if (gate.response) return gate.response;

  if (!(await claimSync(env, { force: true }))) {
    return json({ ok: true, skipped: true, summary: "A sync just ran. Try again in a few seconds.", last: await lastSyncResult(env) });
  }
  const result = await syncDirectory(env, gate.actor);
  if (!result.ok) return json({ ok: false, error: result.error }, 502);
  return json({ ok: true, ...result, summary: `Roblox sync: ${result.summary}` });
});
