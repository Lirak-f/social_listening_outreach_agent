// Read and write the session cookie from Server Components, Server Actions and Route Handlers.

import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  createSessionToken,
  getSessionSecret,
  verifySessionToken,
  type Session,
} from "./auth";

export async function getSession(): Promise<Session | null> {
  // Read the cookie first, even if the secret is missing: reading cookies is what tells
  // Next.js the page is per-request. Otherwise a build without SESSION_SECRET would
  // prerender the page as static, with no session, for good.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const secret = getSessionSecret();
  return secret ? verifySessionToken(token, secret) : null;
}

export async function startSession(reviewer: string, secret: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, createSessionToken(reviewer, secret), {
    httpOnly: true, // not readable from JavaScript in the browser
    secure: process.env.NODE_ENV === "production", // HTTPS only on Vercel
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
