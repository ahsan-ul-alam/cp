import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic check only (per the Next.js docs, Proxy is not an authorization layer): visitors
 * without an admin session cookie are sent to the login page before the shell renders. Real
 * enforcement happens in every /api/admin route (session, MFA, CSRF, RBAC).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has("__Host-cp_admin") || request.cookies.has("cp_admin");
  if (!hasSession && pathname !== "/admin/login" && !pathname.startsWith("/admin/login/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const res = NextResponse.redirect(url);
    res.headers.set("x-robots-tag", "noindex, nofollow");
    return res;
  }
  const res = NextResponse.next();
  res.headers.set("x-robots-tag", "noindex, nofollow");
  res.headers.set("cache-control", "no-store");
  return res;
}

export const config = {
  matcher: ["/admin", "/admin/:path*"],
};
