import { describe, expect, it } from "vitest";
import { cleanQueries, dedupeBatch, ingest, type IngestDeps } from "@/lib/pipeline/ingest";
import { SourceError, postKey, type NormalizedPost, type SourceAdapter } from "@/lib/sources/types";

function post(id: string): NormalizedPost {
  return {
    platform: "bluesky",
    externalId: id,
    url: `https://bsky.app/profile/a/post/${id}`,
    text: `post ${id}`,
    postedAt: new Date("2026-11-28T10:00:00Z"),
    author: { externalId: "did:plc:a", handle: "a.bsky.social" },
  };
}

// A fake Bluesky that returns fixed posts per query, and a fake "already seen" list.
function deps(postsByQuery: Record<string, NormalizedPost[] | Error>, seenIds: string[] = []): IngestDeps {
  const adapter: SourceAdapter = {
    platform: "bluesky",
    async search(query) {
      const result = postsByQuery[query] ?? [];
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return {
    getAdapter: () => adapter,
    isSourceAvailable: (platform) => platform === "bluesky",
    findSeenKeys: async () => new Set(seenIds.map((id) => postKey({ platform: "bluesky", externalId: id }))),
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
    expect(result.posts.map((p) => p.externalId)).toEqual(["1", "2"]);
    expect(result.errors).toEqual([]);
  });

  it("keeps going when one query fails, and reports it", async () => {
    const result = await ingest(
      ["broken", "keys"],
      ["bluesky"],
      {},
      deps({ broken: new SourceError("bluesky", "Bluesky 429: slow down", 429), keys: [post("1")] }),
    );

    expect(result.posts).toHaveLength(1);
    expect(result.errors).toEqual([
      { platform: "bluesky", query: "broken", message: "Bluesky 429: slow down", rateLimited: true },
    ]);
  });

  it("reports sources that have no adapter yet instead of throwing", async () => {
    const result = await ingest(["keys"], ["youtube"], {}, deps({}));
    expect(result.posts).toEqual([]);
    expect(result.errors[0]).toMatchObject({ platform: "youtube", rateLimited: false });
  });
});
