import { base64Url, randomBytes, sha256Base64Url } from "../../../_shared/session.js";

export async function onRequestGet({ request, env }) {
  const clientId = env.ROBLOX_CLIENT_ID || "2627328270927333466";
  if (!env.ROBLOX_CLIENT_SECRET) {
    return new Response("ROBLOX_CLIENT_SECRET is not configured.", { status: 500 });
  }

  const state = base64Url(randomBytes(32));
  const nonce = base64Url(randomBytes(32));
  const verifier = base64Url(randomBytes(32));
  const challenge = await sha256Base64Url(verifier);
  const url = new URL(request.url);
  const redirectUri = `${url.origin}/api/auth/roblox/callback`;
  const requestedReturn = url.searchParams.get("returnTo") || "/staff.html";
  const returnTo = requestedReturn.startsWith("/") && !requestedReturn.startsWith("//")
    ? requestedReturn
    : "/staff.html";

  const authorization = new URL("https://apis.roblox.com/oauth/v1/authorize");
  authorization.searchParams.set("client_id", clientId);
  authorization.searchParams.set("redirect_uri", redirectUri);
  authorization.searchParams.set("scope", "openid profile");
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("state", state);
  authorization.searchParams.set("nonce", nonce);
  authorization.searchParams.set("code_challenge", challenge);
  authorization.searchParams.set("code_challenge_method", "S256");
  authorization.searchParams.set("prompt", "select_account");

  const secure = url.protocol === "https:" ? "Secure;" : "";
  const oauthCookie = `tfo_oauth=${encodeURIComponent(`${state}.${verifier}|${returnTo}`)}; HttpOnly; ${secure} SameSite=Lax; Path=/; Max-Age=600`;
  return new Response(null, {
    status: 302,
    headers: { Location: authorization.toString(), "Set-Cookie": oauthCookie, "Cache-Control": "no-store" }
  });
}
