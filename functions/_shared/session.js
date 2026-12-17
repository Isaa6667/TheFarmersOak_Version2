const encoder = new TextEncoder();

export function base64Url(bytes) {
  let binary = "";
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomBytes(length = 32) {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return base64Url(new Uint8Array(digest));
}

async function hmacSecret(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function signSession(payload, secret) {
  const body = base64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await hmacSecret(secret), encoder.encode(body));
  return `${body}.${base64Url(new Uint8Array(signature))}`;
}

export async function verifySession(cookieValue, secret) {
  if (!cookieValue) return null;
  const separator = cookieValue.lastIndexOf(".");
  if (separator < 1) return null;
  const body = cookieValue.slice(0, separator);
  const signatureText = cookieValue.slice(separator + 1);
  const signature = await crypto.subtle.sign("HMAC", await hmacSecret(secret), encoder.encode(body));
  const expected = base64Url(new Uint8Array(signature));
  if (signatureText !== expected) return null;
  try {
    const binary = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

export function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export async function requireStaff(request, env) {
  if (!env.SESSION_SECRET) return { error: "SESSION_SECRET is not configured", status: 500 };
  const session = await verifySession(getCookie(request, "tfo_session"), env.SESSION_SECRET);
  if (!session) return { error: "Sign in required", status: 401 };

  const allowlist = (env.STAFF_USER_IDS || "").split(/[,\s]+/).filter(Boolean);
  if (allowlist.includes(session.sub)) return { session, role: "management" };

  if (env.DB) {
    const staff = await env.DB.prepare(
      "SELECT roblox_user_id, roblox_username, role, active FROM staff WHERE roblox_user_id = ? AND active = 1"
    ).bind(session.sub).first();
    if (staff) return { session, role: staff.role, staff };
  }

  const groupId = env.ROBLOX_GROUP_ID || "972666931";
  try {
    const response = await fetch(`https://groups.roblox.com/v2/users/${encodeURIComponent(session.sub)}/groups/roles`);
    if (!response.ok) {
      return { error: `Roblox membership lookup returned ${response.status}`, status: 503, userId: session.sub, groupId };
    }

    const membershipData = await response.json();
    const membership = (membershipData.data || []).find(item => String(item.group?.id) === groupId);
    if (!membership?.role) {
      return { error: "This Roblox account is not in The Farmers Oak Roblox group", status: 403, userId: session.sub, groupId };
    }

    const rank = Number(membership.role.rank || 0);
    const groupRole = membership.role.name || "Unknown role";
    if (rank >= 180) return { session, role: "management", rank, groupRole };
    if (rank >= 30) return { session, role: "staff", rank, groupRole };

    return { error: `Your Roblox group rank is ${rank} (${groupRole}); rank 30 or higher is required`, status: 403, rank, groupRole, userId: session.sub, groupId };
  } catch (error) {
    return { error: "Could not verify your Roblox group rank", status: 503, detail: String(error.message || error), userId: session.sub, groupId };
  }
}
