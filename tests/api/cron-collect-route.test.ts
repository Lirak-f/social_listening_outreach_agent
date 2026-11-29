import { beforeEach, describe, expect, it, vi } from "vitest";

// Replace the collector so the route is tested without APIs or a database.
const runCollector = vi.fn();
vi.mock("@/lib/pipeline/collect", () => ({ runCollector: () => runCollector() }));

// The audit row write, so no database is needed.
const recordCronRun = vi.fn();
vi.mock("@/lib/db/queries", () => ({ recordCronRun: (...args: unknown[]) => recordCronRun(...args) }));

const { GET } = await import("@/app/api/cron/collect/route");

const SECRET = "y".repeat(40);
const call = (authorization?: string) =>
  GET(new Request("http://localhost/api/cron/collect", { headers: authorization ? { authorization } : {} }));

describe("GET /api/cron/collect", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    recordCronRun.mockReset().mockResolvedValue(undefined);
    runCollector.mockReset().mockResolvedValue({ types: ["new_baby"], runs: [] });
  });

  it("refuses a request without the cron secret", async () => {
    for (const header of [undefined, "Bearer wrong", SECRET]) expect((await call(header)).status).toBe(401);
    expect(runCollector).not.toHaveBeenCalled();
  });

  it("runs the collector with the right secret", async () => {
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ types: ["new_baby"], runs: [] });
  });

  it("answers 500 without details when the collector fails", async () => {
    runCollector.mockRejectedValue(new Error("db down at db.example"));
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Collect failed." });
  });
});

describe("GET /api/cron/collect audit row", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    recordCronRun.mockReset().mockResolvedValue(undefined);
    runCollector.mockReset().mockResolvedValue({ types: ["new_baby"], runs: [] });
  });

  it("records the summary of a run", async () => {
    await call(`Bearer ${SECRET}`);
    expect(recordCronRun).toHaveBeenCalledWith("collect", { types: ["new_baby"], runs: [] });
  });

  it("records a failed run", async () => {
    runCollector.mockRejectedValue(new Error("db down"));
    await call(`Bearer ${SECRET}`);
    expect(recordCronRun).toHaveBeenCalledWith("collect", { failed: true, error: "db down" });
  });

  it("still answers when the audit write fails", async () => {
    recordCronRun.mockRejectedValue(new Error("db down"));
    expect((await call(`Bearer ${SECRET}`)).status).toBe(200);
  });
});
