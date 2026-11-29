import { describe, expect, it } from "vitest";
import {
  checkPassword,
  clientIp,
  createSessionToken,
  isCronRequest,
  loginAttemptKey,
  safeNextPath,
  verifySessionToken,
} from "@/lib/auth";

const SECRET = "test-secret-that-is-at-least-32-characters";
const NOW = Date.parse("2026-11-29T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("session tokens", () => {
  it("round-trips the reviewer name", () => {
    const token = createSessionToken("Arta", SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW)?.reviewer).toBe("Arta");
  });

  it("rejects a token after 7 days", () => {
    const token = createSessionToken("Arta", SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW + 6 * DAY)).not.toBeNull();
    expect(verifySessionToken(token, SECRET, NOW + 8 * DAY)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const token = createSessionToken("Arta", "another-secret-that-is-32-characters-long", NOW);
    expect(verifySessionToken(token, SECRET, NOW)).toBeNull();
  });

  it("rejects a token whose payload was changed", () => {
    const [, signature] = createSessionToken("Arta", SECRET, NOW).split(".");
    const forged = Buffer.from(JSON.stringify({ reviewer: "Admin", expiresAt: NOW + 365 * DAY })).toString("base64url");
    expect(verifySessionToken(`${forged}.${signature}`, SECRET, NOW)).toBeNull();
  });

  it("rejects missing and malformed tokens", () => {
    for (const token of [undefined, "", "abc", "a.b.c", "not-base64.sig"]) {
      expect(verifySessionToken(token, SECRET, NOW)).toBeNull();
    }
  });
});

describe("checkPassword", () => {
  it("accepts only the exact password", () => {
    expect(checkPassword("hunter2", "hunter2")).toBe(true);
    expect(checkPassword("hunter", "hunter2")).toBe(false);
    expect(checkPassword("", "hunter2")).toBe(false);
  });

  it("never accepts anything when no password is configured", () => {
    expect(checkPassword("", "")).toBe(false);
  });
});

describe("safeNextPath", () => {
  it("keeps paths on this site and drops everything else", () => {
    expect(safeNextPath("/leads/1?x=2")).toBe("/leads/1?x=2");
    expect(safeNextPath("//evil.com")).toBe("/");
    expect(safeNextPath("/\\evil.com")).toBe("/");
    expect(safeNextPath("https://evil.com")).toBe("/");
    expect(safeNextPath(["/a", "/b"])).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
  });

  // Browsers strip tabs and newlines from URLs, so these would become "//evil.com".
  it("blocks tab, newline and backslash tricks", () => {
    for (const next of ["/\t/evil.com", "/\n/evil.com", "/\r\n/evil.com", "/\\/evil.com", "/a\\..\\..\\evil"]) {
      expect(safeNextPath(next)).toBe("/");
    }
  });

  it("keeps percent-encoded characters as part of a local path", () => {
    expect(safeNextPath("/%09/evil.com")).toBe("/%09/evil.com");
    expect(new URL(safeNextPath("/%09/evil.com"), "https://app.example").origin).toBe("https://app.example");
  });
});

describe("isCronRequest", () => {
  const secret = "s".repeat(40);

  it("accepts only the exact bearer header", () => {
    expect(isCronRequest(`Bearer ${secret}`, secret)).toBe(true);
    expect(isCronRequest(secret, secret)).toBe(false);
    expect(isCronRequest(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isCronRequest(null, secret)).toBe(false);
  });

  it("refuses everything when the secret is missing or too short", () => {
    expect(isCronRequest("Bearer ", "")).toBe(false);
    expect(isCronRequest("Bearer short", "short")).toBe(false);
  });
});

describe("login rate limit helpers", () => {
  it("takes the first x-forwarded-for entry as the client IP", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.8" }))).toBe("203.0.113.8");
    expect(clientIp(new Headers())).toBe("unknown");
  });

  it("keys attempts by an HMAC of the IP, never the IP itself", () => {
    const key = loginAttemptKey("203.0.113.7", SECRET);
    expect(key).not.toContain("203.0.113.7");
    expect(loginAttemptKey("203.0.113.7", SECRET)).toBe(key);
    expect(loginAttemptKey("203.0.113.8", SECRET)).not.toBe(key);
  });
});
