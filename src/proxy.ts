// Runs before every request (Next.js 16 "proxy", formerly "middleware").
// Without a valid session: pages redirect to /login, API routes answer 401.
// This is the first gate only. Routes and actions check the session again themselves.

import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, getSessionSecret, verifySessionToken } from "@/lib/auth";

export function proxy(request: NextRequest) {
  const secret = getSessionSecret();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (secret && verifySessionToken(token, secret)) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not logged in." }, { status: 401 });
  }
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", pathname + search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Everything except static files, the login page and the cron route
  // (cron routes check CRON_SECRET themselves, see isCronRequest in src/lib/auth.ts).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|login$|api/cron/).*)"],
};
