import { beforeEach, describe, expect, it, vi } from "vitest";
import { loginConfig } from "@/config/login";

// Replace the database, request headers, cookies and redirect, so the action runs on its own.
const recordLoginAttempt = vi.fn();
const clearLoginAttempts = vi.fn();
const startSession = vi.fn();
const redirect = vi.fn();
vi.mock("@/lib/db/queries", () => ({
  recordLoginAttempt: (...args: unknown[]) => recordLoginAttempt(...args),
  clearLoginAttempts: (...args: unknown[]) => clearLoginAttempts(...args),
}));
vi.mock("@/lib/session", () => ({ startSession: (...args: unknown[]) => startSession(...args), endSession: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirect(path) }));

const { login } = await import("@/app/(auth)/login/actions");

const form = (password: string) => {
  const data = new FormData();
  data.set("reviewer", "Arta");
  data.set("password", password);
  data.set("next", "/audit");
  return data;
};

describe("login action", () => {
  beforeEach(() => {
    vi.useFakeTimers(); // skip the one-second wait on a wrong password
    vi.stubEnv("APP_PASSWORD", "correct horse battery staple");
    vi.stubEnv("SESSION_SECRET", "s".repeat(40));
    recordLoginAttempt.mockReset().mockResolvedValue(1);
    clearLoginAttempts.mockReset().mockResolvedValue(undefined);
    startSession.mockReset().mockResolvedValue(undefined);
    redirect.mockReset();
  });

  const run = async (password: string) => {
    const result = login({}, form(password));
    await vi.runAllTimersAsync();
    return result;
  };

  it("logs in with the right password and clears the attempts", async () => {
    await run("correct horse battery staple");
    expect(startSession).toHaveBeenCalledWith("Arta", "s".repeat(40));
    expect(clearLoginAttempts).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith("/audit");
  });

  it("counts a wrong password and does not log in", async () => {
    expect(await run("wrong")).toEqual({ reviewer: "Arta", error: "Wrong password." });
    expect(recordLoginAttempt).toHaveBeenCalledTimes(1);
    expect(startSession).not.toHaveBeenCalled();
    expect(clearLoginAttempts).not.toHaveBeenCalled();
  });

  it("refuses past the limit, even with the right password", async () => {
    recordLoginAttempt.mockResolvedValue(loginConfig.maxAttempts + 1);
    const result = await run("correct horse battery staple");
    expect(result.error).toMatch(/Too many login attempts/);
    expect(startSession).not.toHaveBeenCalled();
  });

  it("still allows the last attempt inside the limit", async () => {
    recordLoginAttempt.mockResolvedValue(loginConfig.maxAttempts);
    await run("correct horse battery staple");
    expect(startSession).toHaveBeenCalled();
  });

  it("refuses when the database cannot record the attempt", async () => {
    recordLoginAttempt.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await run("correct horse battery staple");
    expect(result.error).toMatch(/unavailable/);
    expect(startSession).not.toHaveBeenCalled();
  });

  it("keys the attempt by a hash of the IP and a window start", async () => {
    await run("wrong");
    const [ipKey, since] = recordLoginAttempt.mock.calls[0];
    expect(ipKey).not.toContain("203.0.113.7");
    expect(since).toBeInstanceOf(Date);
  });
});
