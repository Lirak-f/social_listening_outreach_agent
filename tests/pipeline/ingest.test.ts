import { describe, expect, it } from "vitest";
import { llmConfig } from "@/config/llm";
import type { ExtractionResult } from "@/lib/pipeline/extract";
import type { PersistPlan } from "@/lib/pipeline/persist";
import { cleanQueries, dedupeBatch, ingest, type IngestDeps } from "@/lib/pipeline/ingest";
import { SourceError, postKey, type NormalizedPost, type SourceAdapter } from "@/lib/sources/types";

const NOW = new Date("2026-11-29T10:00:00Z");

function post(id: string, author = "did:plc:a", text = `Finally got the keys to our new home (${id})`): NormalizedPost {
  return {
    platform: "bluesky",
    externalId: id,
    url: `https://bsky.app/profile/a/post/${id}`,
    text,
    postedAt: new Date("2026-11-28T10:00:00Z"),
    author: { externalId: author, handle: `${author}.bsky.social` },
  };
}

const noDrops: ExtractionResult["droppedSignals"] = {
  unknown_type: 0, excluded_type: 0, excluded_post: 0, not_english: 0, not_self: 0, long_ago: 0, low_confidence: 0, evidence_not_found: 0,
};

// A fake LLM: every post it sees gets one home-purchase signal.
async function fakeExtract(posts: NormalizedPost[]): Promise<ExtractionResult> {
  return {
    analyzed: posts.map((p) => ({
      post: p,
      language: "en",
      signals: [{ type: "home_purchase", tier: 2, subject: "self", timing: "past", evidence: "got the keys", confidence: 0.9, sensitive: false }],
    })),
    failed: [],
    droppedSignals: noDrops,
  };
}

// Plans handed to the fake database, so tests can check what would be stored.
let savedPlans: PersistPlan[] = [];
// Queries the fake Bluesky was asked live.
let liveSearches: string[] = [];

// A fake Bluesky that returns fixed posts per query, a fake "already seen" list, and fake
// recordings: `recorded` maps a query to the posts its fixture holds.
function deps(
  postsByQuery: Record<string, NormalizedPost[] | Error>,
  seenIds: string[] = [],
  extract: IngestDeps["extractSignals"] = fakeExtract,
  recorded: Record<string, NormalizedPost[]> = {},
): IngestDeps {
  savedPlans = [];
  liveSearches = [];
  const adapter: SourceAdapter = {
    platform: "bluesky",
    async search(query) {
      liveSearches.push(query);
      const result = postsByQuery[query] ?? [];
      if (result instanceof Error) throw result;
      return result;
    },
    parseRecorded: (response) => response as NormalizedPost[],
  };
  return {
    getAdapter: () => adapter,
    isSourceAvailable: (platform) => platform === "bluesky",
    findSeenKeys: async () => new Set(seenIds.map((id) => postKey({ platform: "bluesky", externalId: id }))),
    findBlockedAuthorKeys: async () => new Set(),
    extractSignals: extract,
    savePersistPlan: async (plan) => {
      savedPlans.push(plan);
      const posts = plan.people.flatMap((p) => p.posts);
      return {
        people: plan.people.length,
        posts: posts.length,
        signals: posts.flatMap((p) => p.signals).length,
        processed: plan.processed.length,
      };
    },
    findFixture: (_platform, query) =>
      recorded[query] ? { query, recordedAt: "2026-11-29T12:00:00Z", response: recorded[query] } : undefined,
    useFixtures: () => false,
    now: () => NOW,
  };
}

describe("cleanQueries", () => {
  it("trims, collapses spaces and drops empty and repeated keywords", () => {
    expect(cleanQueries(["  got   the keys ", "", "Got the keys", '"we\'re expecting"'])).toEqual([
      "got the keys",
      '"we\'re expecting"',
    ]);
  });

  it("caps the number of queries per run", () => {
    const many = Array.from({ length: 30 }, (_, i) => `keyword ${i}`);
    expect(cleanQueries(many)).toHaveLength(10);
  });
});

describe("dedupeBatch", () => {
  it("keeps the first copy of each post", () => {
    expect(dedupeBatch([post("1"), post("2"), post("1")]).map((p) => p.externalId)).toEqual(["1", "2"]);
  });
});

describe("ingest", () => {
  it("dedupes across queries and against earlier runs", async () => {
    const result = await ingest(
      ["keys", "closing"],
      ["bluesky"],
      {},
      deps({ keys: [post("1"), post("2")], closing: [post("2"), post("3")] }, ["3"]),
    );

    expect(result.fetched).toBe(4);
    expect(result.duplicates).toBe(1);
    expect(result.alreadySeen).toBe(1);
    expect(result.newPosts).toBe(2);
    expect(result.analyzed).toBe(2);
    expect(result.errors).toEqual([]);
  });

  it("keeps going when one query fails, and reports it", async () => {
    const result = await ingest(
      ["broken", "keys"],
      ["bluesky"],
      {},
      deps({ broken: new SourceError("bluesky", "Bluesky 429: slow down", 429), keys: [post("1")] }),
    );

    expect(result.newPosts).toBe(1);
    expect(result.errors).toEqual([
      { platform: "bluesky", query: "broken", message: "Bluesky 429: slow down", rateLimited: true, usedRecordedData: false },
    ]);
  });

  it("searches a multi-word keyword as an exact phrase (D18)", async () => {
    await ingest(["got the keys"], ["bluesky"], {}, deps({}));
    expect(liveSearches).toEqual(['"got the keys"']);
  });

  it("falls back to recorded data when the live search fails, and flags it", async () => {
    const result = await ingest(
      ["keys"],
      ["bluesky"],
      {},
      deps({ keys: new SourceError("bluesky", "Bluesky 503", 503) }, [], fakeExtract, { keys: [post("r1")] }),
    );
    expect(result.recordedPosts).toBe(1);
    expect(result.errors[0]).toMatchObject({ query: "keys", usedRecordedData: true });
    expect(result.people[0].posts[0].post.fromFixture).toBe(true);
    expect(savedPlans[0].people[0].posts[0].post.fromFixture).toBe(true);
  });

  it("never uses recorded data while the live search works", async () => {
    const result = await ingest(["keys"], ["bluesky"], {}, deps({ keys: [post("1")] }, [], fakeExtract, { keys: [post("r1")] }));
    expect(result.recordedPosts).toBe(0);
    expect(result.people[0].posts[0].post.fromFixture).toBeUndefined();
  });

  it("with USE_FIXTURES on, uses recordings only and never calls the live API", async () => {
    const d = deps({ keys: [post("1")] }, [], fakeExtract, { keys: [post("r1")] });
    d.useFixtures = () => true;
    const result = await ingest(["keys", "other"], ["bluesky"], {}, d);
    expect(liveSearches).toEqual([]);
    expect(result.recordedPosts).toBe(1);
    expect(result.errors).toEqual([
      expect.objectContaining({ query: "other", message: expect.stringMatching(/No recorded data/) }),
    ]);
  });

  it("reports sources that have no adapter yet instead of throwing", async () => {
    const result = await ingest(["keys"], ["youtube"], {}, deps({}));
    expect(result.newPosts).toBe(0);
    expect(result.errors[0]).toMatchObject({ platform: "youtube", rateLimited: false });
  });

  it("pre-filters before the LLM and counts the reasons", async () => {
    const seenByLlm: string[] = [];
    const extract = async (posts: NormalizedPost[]) => {
      seenByLlm.push(...posts.map((p) => p.externalId));
      return fakeExtract(posts);
    };
    const result = await ingest(
      ["keys"],
      ["bluesky"],
      {},
      deps({ keys: [post("1"), post("2", "did:plc:b", "Got the keys?")] }, [], extract),
    );
    expect(seenByLlm).toEqual(["1"]);
    expect(result.prefilterDropped).toEqual({ too_short: 1 });
    // The dropped post is remembered as processed, so it is skipped next time.
    expect(savedPlans[0].processed).toEqual([{ platform: "bluesky", externalId: "2" }]);
    expect(result.stored).toEqual({ people: 1, posts: 1, signals: 1, processed: 1 });
  });

  it("stores nothing for failed or over-the-cap posts, so they are retried", async () => {
    const extract = async (posts: NormalizedPost[]): Promise<ExtractionResult> => ({
      analyzed: [],
      failed: posts,
      droppedSignals: noDrops,
    });
    await ingest(["keys"], ["bluesky"], {}, deps({ keys: [post("1")] }, [], extract));
    expect(savedPlans[0]).toEqual({ people: [], processed: [] });
  });

  it("still returns the results when saving fails, and says so", async () => {
    const failing = deps({ keys: [post("1")] });
    failing.savePersistPlan = async () => {
      throw new Error("connection refused");
    };
    const result = await ingest(["keys"], ["bluesky"], {}, failing);
    expect(result.people).toHaveLength(1);
    expect(result.stored).toBeUndefined();
    expect(result.storeError).toMatch(/nothing from this run was stored/);
  });

  it("groups signals into people, highest score first", async () => {
    const result = await ingest(
      ["keys"],
      ["bluesky"],
      {},
      deps({ keys: [post("1", "did:plc:a"), post("2", "did:plc:b"), post("3", "did:plc:a")] }),
    );
    expect(result.people.map((p) => [p.author.externalId, p.posts.length])).toEqual([
      ["did:plc:a", 2],
      ["did:plc:b", 1],
    ]);
    expect(result.people[0].score).toBeGreaterThan(result.people[1].score);
  });

  it("sends at most maxPostsPerRun posts to the LLM and reports the rest", async () => {
    const cap = llmConfig.maxPostsPerRun;
    const many = Array.from({ length: cap + 10 }, (_, i) => post(String(i), `did:plc:${i}`));
    const result = await ingest(["keys"], ["bluesky"], {}, deps({ keys: many }));
    expect(result.analyzed).toBe(cap);
    expect(result.notAnalyzed).toBe(10);
  });

  it("can analyze fewer posts than maxPostsPerRun, but never more", async () => {
    const many = Array.from({ length: llmConfig.maxPostsPerRun + 5 }, (_, i) => post(String(i), `did:plc:${i}`));
    const small = await ingest(["keys"], ["bluesky"], { maxPostsToAnalyze: 3 }, deps({ keys: many }));
    expect(small.analyzed).toBe(3);
    const big = await ingest(["keys"], ["bluesky"], { maxPostsToAnalyze: 1000 }, deps({ keys: many }));
    expect(big.analyzed).toBe(llmConfig.maxPostsPerRun);
  });

  it("reports posts whose LLM batch failed", async () => {
    const extract = async (posts: NormalizedPost[]): Promise<ExtractionResult> => ({
      analyzed: [],
      failed: posts,
      droppedSignals: noDrops,
    });
    const result = await ingest(["keys"], ["bluesky"], {}, deps({ keys: [post("1")] }, [], extract));
    expect(result.llmFailed).toBe(1);
    expect(result.people).toEqual([]);
  });

  it("skips authors marked do not contact: no LLM call, nothing stored, marked processed", async () => {
    const seenByLlm: string[] = [];
    const extract = async (posts: NormalizedPost[]) => {
      seenByLlm.push(...posts.map((p) => p.externalId));
      return fakeExtract(posts);
    };
    const d = deps({ keys: [post("1", "did:plc:blocked"), post("2", "did:plc:ok")] }, [], extract);
    d.findBlockedAuthorKeys = async () => new Set(["bluesky:did:plc:blocked"]);
    const result = await ingest(["keys"], ["bluesky"], {}, d);
    expect(result.doNotContact).toBe(1);
    expect(seenByLlm).toEqual(["2"]);
    expect(result.people.map((p) => p.author.externalId)).toEqual(["did:plc:ok"]);
    expect(savedPlans[0].processed).toContainEqual({ platform: "bluesky", externalId: "1" });
  });
});
