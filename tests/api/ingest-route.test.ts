import { beforeEach, describe, expect, it, vi } from "vitest";

// Replace the session and the pipeline so the route can be tested on its own.
const getSession = vi.fn();
const ingest = vi.fn();
vi.mock("@/lib/session", () => ({ getSession: () => getSession() }));
vi.mock("@/lib/pipeline/ingest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pipeline/ingest")>()),
  ingest: (...args: unknown[]) => ingest(...args),
}));

const { POST } = await import("@/app/api/ingest/route");

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/ingest", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/ingest", () => {
  beforeEach(() => {
    getSession.mockReset().mockResolvedValue({ reviewer: "Arta", expiresAt: Date.now() + 60_000 });
    ingest.mockReset().mockResolvedValue({
      queries: ["keys"], sources: ["bluesky"], fetched: 0, duplicates: 0, alreadySeen: 0, newPosts: 0,
      prefilterDropped: {}, analyzed: 0, notAnalyzed: 0, llmFailed: 0, droppedSignals: {}, people: [], errors: [],
    });
  });

  it("answers 401 without a session, even if the proxy was skipped", async () => {
    getSession.mockResolvedValue(null);
    const res = await post({ queries: ["keys"] });
    expect(res.status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
  });

  it("rejects a request with only blank keywords", async () => {
    for (const queries of [[], [""], ["   ", "\n"]]) {
      const res = await post({ queries });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Enter at least one keyword." });
    }
    expect(ingest).not.toHaveBeenCalled();
  });

  it("runs ingest for valid keywords", async () => {
    const res = await post({ queries: ["keys", " "], sources: ["bluesky"] });
    expect(res.status).toBe(200);
    expect(ingest).toHaveBeenCalledWith(["keys", " "], ["bluesky"]);
  });
});
