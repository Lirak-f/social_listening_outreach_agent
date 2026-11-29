import { beforeEach, describe, expect, it, vi } from "vitest";

// Replace the retention job so the route is tested without a database.
const runRetention = vi.fn();
vi.mock("@/lib/pipeline/retention", () => ({ runRetention: () => runRetention() }));

// The audit row write, so no database is needed.
const recordCronRun = vi.fn();
vi.mock("@/lib/db/queries", () => ({ recordCronRun: (...args: unknown[]) => recordCronRun(...args) }));

const { GET } = await import("@/app/api/cron/retention/route");

const SECRET = "x".repeat(40);
const call = (authorization?: string) =>
  GET(new Request("http://localhost/api/cron/retention", { headers: authorization ? { authorization } : {} }));

describe("GET /api/cron/retention", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    recordCronRun.mockReset().mockResolvedValue(undefined);
    runRetention.mockReset().mockResolvedValue({
      cutoff: new Date("2026-10-30T03:00:00Z"),
      deleted: { drafts: 0, posts: 2, signals: 0, people: 1, processed: 7 },
    });
  });

  it("refuses a request without the cron secret", async () => {
    for (const header of [undefined, "Bearer wrong", SECRET]) {
      expect((await call(header)).status).toBe(401);
    }
    expect(runRetention).not.toHaveBeenCalled();
  });

  it("refuses everything when CRON_SECRET is not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(runRetention).not.toHaveBeenCalled();
  });

  it("runs retention with the right secret and reports what it deleted", async () => {
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      cutoff: "2026-10-30T03:00:00.000Z",
      deleted: { drafts: 0, posts: 2, signals: 0, people: 1, processed: 7 },
    });
  });

  it("answers 500 without details when the job fails", async () => {
    runRetention.mockRejectedValue(new Error("connection refused to db.example"));
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Retention failed." });
  });
});

describe("GET /api/cron/retention audit row", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    recordCronRun.mockReset().mockResolvedValue(undefined);
    runRetention.mockReset().mockResolvedValue({
      cutoff: new Date("2026-10-30T03:00:00Z"),
      deleted: { drafts: 0, posts: 2, signals: 0, people: 1, processed: 7 },
    });
  });

  it("records the counts of a run", async () => {
    await call(`Bearer ${SECRET}`);
    expect(recordCronRun).toHaveBeenCalledWith("retention", {
      cutoff: "2026-10-30T03:00:00.000Z",
      deleted: { drafts: 0, posts: 2, signals: 0, people: 1, processed: 7 },
    });
  });

  it("records a failed run", async () => {
    runRetention.mockRejectedValue(new Error("connection refused"));
    await call(`Bearer ${SECRET}`);
    expect(recordCronRun).toHaveBeenCalledWith("retention", { failed: true, error: "connection refused" });
  });

  it("still answers when the audit write fails", async () => {
    recordCronRun.mockRejectedValue(new Error("db down"));
    expect((await call(`Bearer ${SECRET}`)).status).toBe(200);
  });

  it("writes no row for a refused request", async () => {
    await call("Bearer wrong");
    expect(recordCronRun).not.toHaveBeenCalled();
  });
});
