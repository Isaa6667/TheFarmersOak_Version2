import { requireStaff } from "./_shared/session.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const isStaffRoute = path === "/staff" || path === "/staff.html" ||
    path.startsWith("/staff/") || path === "/backrooms" || path.startsWith("/backrooms/");

  if (!isStaffRoute) return context.next();

  const result = await requireStaff(context.request, context.env);
  if (result.error) {
    if (result.status === 401) {
      const login = new URL("/api/auth/roblox/login", url.origin);
      login.searchParams.set("returnTo", url.pathname);
      return Response.redirect(login.toString(), 302);
    }
    if (result.status === 403) {
      const detail = result.rank != null
        ? `Your Roblox rank is ${result.rank} (${result.groupRole || "unknown role"}). Rank 30 or higher is required.`
        : (result.error || "This Roblox account is not authorised for staff access.");
      return new Response(detail, { status: 403 });
    }
    return new Response(result.error, { status: result.status || 500 });
  }

  return context.next();
}
