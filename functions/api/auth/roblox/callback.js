import { getCookie, signSession } from "../../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  if (oauthError) {
    return Response.redirect(`${url.origin}/staff.html?error=oauth&reason=${encodeURIComponent(oauthError)}`, 302);
  }
  const oauthCookie = getCookie(request, "tfo_oauth");

  if (!code || !state || !oauthCookie) {
    return Response.redirect(`${url.origin}/staff.html?error=oauth`, 302);
  }

  let storedState, verifier, returnTo;
  try {
    const oauthData = decodeURIComponent(oauthCookie).split("|");
    [storedState, verifier] = oauthData[0].split(".");
    returnTo = oauthData.slice(1).join("|");
  } catch {
    return Response.redirect(`${url.origin}/staff.html?error=oauth`, 302);
  }
  if (state !== storedState) {
    return Response.redirect(`${url.origin}/staff.html?error=oauth`, 302);
  }
  if (!returnTo || !returnTo.startsWith("/") || returnTo.startsWith("//")) returnTo = "/staff.html";

  const clientId = env.ROBLOX_CLIENT_ID || "2627328270927333466";
  const clientSecret = env.ROBLOX_CLIENT_SECRET;
  if (!clientSecret || !env.SESSION_SECRET) {
    return Response.redirect(`${url.origin}/staff.html?error=config`, 302);
  }

  const tokenResponse = await fetch("https://apis.roblox.com/oauth/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: verifier,
      redirect_uri: `${url.origin}/api/auth/roblox/callback`
    })
  });
  if (!tokenResponse.ok) return Response.redirect(`${url.origin}/staff.html?error=token`, 302);

  const tokens = await tokenResponse.json();
  const userResponse = await fetch("https://apis.roblox.com/oauth/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` }
  });
  if (!userResponse.ok) return Response.redirect(`${url.origin}/staff.html?error=user`, 302);

  const user = await userResponse.json();
  if (!user.sub) return Response.redirect(`${url.origin}/staff.html?error=user`, 302);

  const session = await signSession({
    sub: String(user.sub),
    name: user.name || user.preferred_username || "Roblox user",
    username: user.preferred_username || "",
    picture: user.picture || "",
    exp: Date.now() + 12 * 60 * 60 * 1000
  }, env.SESSION_SECRET);

  const secure = url.protocol === "https:" ? "Secure;" : "";
  const headers = new Headers({ Location: `${url.origin}${returnTo}`, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", `tfo_session=${session}; HttpOnly; ${secure} SameSite=Lax; Path=/; Max-Age=43200`);
  headers.append("Set-Cookie", "tfo_oauth=; HttpOnly; Path=/; Max-Age=0");
  return new Response(null, { status: 302, headers });
}
