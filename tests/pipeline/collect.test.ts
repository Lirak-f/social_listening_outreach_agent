import { describe, expect, it } from "vitest";
import { collectorConfig } from "@/config/collector";
import { leadSignalTypes } from "@/config/signals";
import { collectorQueries, runCollector, typesForDay } from "@/lib/pipeline/collect";
import type { IngestResult } from "@/lib/pipeline/ingest";

const DAY_MS = 86_400_000;
const day = (n: number) => new Date(n * DAY_MS + 6 * 3_600_000); // 06:00 UTC on day n

function result(overrides: Partial<IngestResult> = {}): IngestResult {
  return {
    queries: [], sources: [], fetched: 10, recordedPosts: 0, duplicates: 0, alreadySeen: 2, newPosts: 8,
    doNotContact: 0, prefilterDropped: {}, analyzed: 5, notAnalyzed: 0, llmFailed: 0,
    droppedSignals: {} as IngestResult["droppedSignals"], people: [], stored: { people: 1, posts: 1, signals: 1, processed: 4 },
    errors: [], ...overrides,
  };
}

describe("typesForDay", () => {
  it("covers every lead type once per cycle, typesPerDay at a time", () => {
    const all = leadSignalTypes().map((t) => t.id);
    const cycle = Math.ceil(all.length / collectorConfig.typesPerDay);
    const seen = Array.from({ length: cycle }, (_, i) => typesForDay(day(1000 * cycle + i))).flat();
    expect(new Set(seen)).toEqual(new Set(all));
    expect(typesForDay(day(5))).toHaveLength(collectorConfig.typesPerDay);
  });

  it("is the same all day and changes the next day", () => {
    expect(typesForDay(new Date(5 * DAY_MS))).toEqual(typesForDay(new Date(6 * DAY_MS - 1)));
    expect(typesForDay(day(5))).not.toEqual(typesForDay(day(6)));
  });
});

describe("collectorQueries", () => {
  it("quotes phrases and takes them from each type in turn, so a cap keeps both types", () => {
    const queries = collectorQueries(["new_baby", "home_purchase"], "phrases", 4);
    expect(queries).toEqual(['"we\'re expecting"', '"got the keys"', '"36 weeks"', '"closing day"']);
  });

  it("gives hashtags for Mastodon, and nothing for a type without any", () => {
    expect(collectorQueries(["home_purchase"], "hashtags", 2)).toEqual(["#newhome", "#firsthome"]);
    expect(collectorQueries(["divorce"], "hashtags", 6)).toEqual([]);
  });
});

describe("runCollector", () => {
  it("runs ingest once per source with its own queries and LLM share", async () => {
    const calls: { queries: string[]; sources: string[]; options: unknown }[] = [];
    const summary = await runCollector(day(0), async (queries, sources, options) => {
      calls.push({ queries, sources: sources ?? [], options });
      return result();
    });
    expect(calls.map((c) => c.sources)).toEqual(collectorConfig.sources.map((s) => [s.platform]));
    expect(calls[0].options).toMatchObject({ limit: collectorConfig.perQueryLimit, maxPostsToAnalyze: collectorConfig.sources[0].postsToAnalyze });
    expect(calls[1].queries.every((q) => q.startsWith("#"))).toBe(true);
    expect(summary.runs[0]).toMatchObject({ fetched: 10, newPosts: 8, analyzed: 5, storedPosts: 1, errors: [] });
  });

  it("keeps going when one source throws, and reports source errors", async () => {
    let n = 0;
    const summary = await runCollector(day(0), async () => {
      n++;
      if (n === 1) throw new Error("boom");
      return result({ errors: [{ platform: "mastodon", query: "#newhome", message: "429", rateLimited: true, usedRecordedData: true }] });
    });
    expect(summary.runs).toHaveLength(2);
    expect(summary.runs[0].errors).toEqual(["boom"]);
    expect(summary.runs[1].errors[0]).toMatch(/recorded data used/);
  });

  it("stays inside the per-run LLM budget in total", () => {
    const total = collectorConfig.sources.reduce((sum, s) => sum + s.postsToAnalyze, 0);
    expect(total).toBeLessThanOrEqual(48);
  });
});
