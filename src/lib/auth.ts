// Shared-password login (docs/ARCHITECTURE.md section 10, DECISIONS.md D15).
//
// The session cookie is "<payload>.<signature>":
//   payload   = base64url of {"reviewer":"Arta","expiresAt":1767225600000}
//   signature = HMAC-SHA256 of the payload with SESSION_SECRET
// Nobody can change the reviewer name or the expiry without knowing the secret.
// Plain functions with no Next.js imports, so the proxy, routes and tests can all use them.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const SESSION_COOKIE = "slo_session";
export const SESSION_DAYS = 7;
const MIN_SECRET_LENGTH = 32;

const SessionPayload = z.object({
  reviewer: z.string().min(1),
  expiresAt: z.number(),
});
export type Session = z.infer<typeof SessionPayload>;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Compare two strings in constant time, so the time taken does not reveal how much matched. */
function safeEqual(a: string, b: string): boolean {
  // Hash first: timingSafeEqual needs equal lengths, and hashing hides the real length.
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

/** The secret, or null if it is missing or too short to be safe. */
export function getSessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

export function checkPassword(given: string, expected: string): boolean {
  return expected.length > 0 && safeEqual(given, expected);
}

/**
 * The client's IP, for the login rate limit. On Vercel, x-forwarded-for is set by the platform
 * (a client cannot fake it there); its first entry is the client. Locally there is none, so
 * every local attempt shares the "unknown" bucket.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

/** What the database stores for an IP: an HMAC, so the table never holds a raw IP address. */
export function loginAttemptKey(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(`login:${ip}`).digest("base64url");
}

/**
 * Is this request from Vercel Cron? Vercel sends "Authorization: Bearer <CRON_SECRET>".
 * Cron routes skip the login (see src/proxy.ts), so this check is their only gate.
 */
export function isCronRequest(authorization: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < MIN_SECRET_LENGTH || !authorization) return false;
  return safeEqual(authorization, `Bearer ${secret}`);
}

export function createSessionToken(reviewer: string, secret: string, now = Date.now()): string {
  const session: Session = { reviewer, expiresAt: now + SESSION_DAYS * 24 * 60 * 60 * 1000 };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

/** The session inside a token, or null if the token is missing, tampered with or expired. */
export function verifySessionToken(
  token: string | undefined,
  secret: string,
  now = Date.now(),
): Session | null {
  if (!token) return null;
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  if (!safeEqual(signature, sign(payload, secret))) return null;

  try {
    const session = SessionPayload.parse(JSON.parse(Buffer.from(payload, "base64url").toString()));
    return session.expiresAt > now ? session : null;
  } catch {
    return null;
  }
}

/**
 * Only allow redirects back to a path on this site. Anything else becomes "/".
 * Browsers drop tabs and newlines from URLs and read "\" as "/", so "/\t/evil.com"
 * turns into "//evil.com" (another site). We reject those characters outright, then
 * resolve the path against a dummy origin and check that the origin did not change.
 */
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/")) return "/";
  if (hasControlCharOrBackslash(next)) return "/";

  const base = "http://same-site.invalid";
  const url = new URL(next, base);
  return url.origin === base ? url.pathname + url.search + url.hash : "/";
}

function hasControlCharOrBackslash(s: string): boolean {
  for (const char of s) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || char === "\\") return true;
  }
  return false;
}
