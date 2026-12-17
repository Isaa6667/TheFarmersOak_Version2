export async function onRequestPost({ request }) {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" ? "Secure;" : "";
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${url.origin}/staff.html`,
      "Set-Cookie": `tfo_session=; HttpOnly; ${secure} SameSite=Lax; Path=/; Max-Age=0`
    }
  });
}
