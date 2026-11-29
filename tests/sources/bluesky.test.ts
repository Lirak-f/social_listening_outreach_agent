import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createBlueskyAdapter,
  normalizeBlueskyPost,
  parseSearchResponse,
  type BlueskyPostView,
} from "@/lib/sources/bluesky";
import { SourceError } from "@/lib/sources/types";

const FIXTURE_DIR = "fixtures/bluesky";

function view(overrides: Partial<BlueskyPostView> = {}): BlueskyPostView {
  return {
    uri: "at://did:plc:abc123/app.bsky.feed.post/3kxyz",
    indexedAt: "2026-11-28T10:00:01.000Z",
    author: { did: "did:plc:abc123", handle: "sam.bsky.social", displayName: "Sam" },
    record: { text: "Finally got the keys today!", createdAt: "2026-11-28T10:00:00.000Z", langs: ["en"] },
    ...overrides,
  };
}

describe("normalizeBlueskyPost", () => {
  it("maps a post view to a NormalizedPost with a working web link", () => {
    const post = normalizeBlueskyPost(view());
    expect(post).toMatchObject({
      platform: "bluesky",
      externalId: "at://did:plc:abc123/app.bsky.feed.post/3kxyz",
      url: "https://bsky.app/profile/sam.bsky.social/post/3kxyz",
      text: "Finally got the keys today!",
      lang: "en",
      author: {
        externalId: "did:plc:abc123",
        handle: "sam.bsky.social",
        displayName: "Sam",
        profileUrl: "https://bsky.app/profile/sam.bsky.social",
      },
    });
    expect(post.postedAt.toISOString()).toBe("2026-11-28T10:00:00.000Z");
  });

  it("flags accounts that carry the bot label", () => {
    const bot = normalizeBlueskyPost(
      view({ author: { did: "did:plc:abc123", handle: "b.bsky.social", labels: [{ val: "bot" }] } }),
    );
    expect(bot.author.isBot).toBe(true);
    expect(normalizeBlueskyPost(view()).author.isBot).toBeUndefined();
  });

  it("links by DID when the handle is invalid", () => {
    const post = normalizeBlueskyPost(
      view({ author: { did: "did:plc:abc123", handle: "handle.invalid" } }),
    );
    expect(post.url).toBe("https://bsky.app/profile/did:plc:abc123/post/3kxyz");
  });

  it("uses indexedAt when createdAt is invalid or in the future", () => {
    const bad = normalizeBlueskyPost(view({ record: { text: "x", createdAt: "not a date" } }));
    expect(bad.postedAt.toISOString()).toBe("2026-11-28T10:00:01.000Z");

    const future = normalizeBlueskyPost(
      view({ record: { text: "x", createdAt: "2030-01-01T00:00:00.000Z" } }),
    );
    expect(future.postedAt.toISOString()).toBe("2026-11-28T10:00:01.000Z");
  });
});

describe("parseSearchResponse", () => {
  it("skips posts that do not match the expected shape", () => {
    const { posts, cursor } = parseSearchResponse({
      posts: [view(), { uri: "at://broken" }],
      cursor: "next",
    });
    expect(posts).toHaveLength(1);
    expect(cursor).toBe("next");
  });

  it("skips a post with no usable date instead of failing the whole response", () => {
    const noDate = view({ indexedAt: "garbage", record: { text: "x", createdAt: "also garbage" } });
    const { posts } = parseSearchResponse({ posts: [noDate, view()] });
    expect(posts).toHaveLength(1);
    expect(() => posts[0].postedAt.toISOString()).not.toThrow();
  });

  it.each(readdirSync(FIXTURE_DIR))("parses every post in the recorded fixture %s", (file) => {
    const fixture = JSON.parse(readFileSync(`${FIXTURE_DIR}/${file}`, "utf8"));
    const { posts } = parseSearchResponse(fixture.response);
    expect(posts.length).toBe(fixture.response.posts.length);
    for (const post of posts) {
      expect(post.url).toMatch(/^https:\/\/bsky\.app\/profile\/[^/]+\/post\/[^/]+$/);
      expect(Number.isNaN(post.postedAt.getTime())).toBe(false);
    }
  });
});

// A fake fetch that records each request and answers from a list of handlers.
function fakeFetch(handler: (url: URL, init?: RequestInit) => Response) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { fetchFn, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("createBlueskyAdapter", () => {
  it("searches the public AppView without a token when no app password is set", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ posts: [view()] }));
    const adapter = createBlueskyAdapter({ fetchFn, handle: "", appPassword: "" });

    const posts = await adapter.search('"got the keys"', { limit: 10 });

    expect(posts).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.origin).toBe("https://api.bsky.app");
    expect(calls[0].url.searchParams.get("q")).toBe('"got the keys"');
    expect(calls[0].url.searchParams.get("limit")).toBe("10");
  });

  // Answers every search with `limit` posts and a cursor to the next page.
  function pagingFetch() {
    return fakeFetch((url) => {
      if (url.pathname.endsWith("createSession")) return json({ accessJwt: "token" });
      const page = url.searchParams.get("cursor") ?? "0";
      const uri = (n: number) => `at://did:plc:a/app.bsky.feed.post/p${page}-${n}`;
      const posts = Array.from({ length: Number(url.searchParams.get("limit")) }, (_, n) =>
        view({ uri: uri(n) }),
      );
      return json({ posts, cursor: String(Number(page) + 1) });
    });
  }

  it("pages with the cursor until it reaches the limit when logged in", async () => {
    const { fetchFn, calls } = pagingFetch();
    const adapter = createBlueskyAdapter({ fetchFn, handle: "me.bsky.social", appPassword: "pw" });

    const posts = await adapter.search("keys", { limit: 150 });

    expect(posts).toHaveLength(150);
    const searches = calls.filter((c) => c.url.pathname.endsWith("searchPosts"));
    expect(searches.map((c) => c.url.searchParams.get("limit"))).toEqual(["100", "50"]);
  });

  it("fetches one page only when anonymous (cursor requests get 403)", async () => {
    const { fetchFn, calls } = pagingFetch();
    const adapter = createBlueskyAdapter({ fetchFn, handle: "", appPassword: "" });

    const posts = await adapter.search("keys", { limit: 150 });

    expect(posts).toHaveLength(100);
    expect(calls).toHaveLength(1);
  });

  it("logs in once and reuses the token for later searches", async () => {
    const { fetchFn, calls } = fakeFetch((url) =>
      url.pathname.endsWith("createSession") ? json({ accessJwt: "token-1" }) : json({ posts: [] }),
    );
    const adapter = createBlueskyAdapter({ fetchFn, handle: "me.bsky.social", appPassword: "pw" });

    await adapter.search("a", { limit: 5 });
    await adapter.search("b", { limit: 5 });

    const paths = calls.map((c) => c.url.pathname.split("/").pop());
    expect(paths).toEqual(["com.atproto.server.createSession", "app.bsky.feed.searchPosts", "app.bsky.feed.searchPosts"]);
    expect(calls[1].url.origin).toBe("https://bsky.social");
    expect(new Headers(calls[1].init?.headers).get("Authorization")).toBe("Bearer token-1");
  });

  it("logs in again once when the token has expired", async () => {
    let logins = 0;
    const { fetchFn } = fakeFetch((url, init) => {
      if (url.pathname.endsWith("createSession")) return json({ accessJwt: `token-${++logins}` });
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer token-1"
        ? json({ error: "ExpiredToken", message: "Token has expired" }, 400)
        : json({ posts: [view()] });
    });
    const adapter = createBlueskyAdapter({ fetchFn, handle: "me.bsky.social", appPassword: "pw" });

    const posts = await adapter.search("a", { limit: 5 });

    expect(posts).toHaveLength(1);
    expect(logins).toBe(2);
  });

  it("throws a SourceError marked as rate limited on HTTP 429", async () => {
    const { fetchFn } = fakeFetch(() => json({ error: "RateLimitExceeded" }, 429));
    const adapter = createBlueskyAdapter({ fetchFn, handle: "", appPassword: "" });

    const error = await adapter.search("a", { limit: 5 }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).rateLimited).toBe(true);
  });

  it("keeps the raw API body out of the message shown in the UI", async () => {
    const body = { error: "AuthenticationRequired", message: "Invalid identifier or password" };
    const { fetchFn } = fakeFetch(() => json(body, 401));
    const adapter = createBlueskyAdapter({ fetchFn, handle: "me.bsky.social", appPassword: "wrong" });

    const error = (await adapter.search("a", { limit: 5 }).catch((e: unknown) => e)) as SourceError;

    expect(error.message).toBe("Bluesky login failed. Check BLUESKY_HANDLE and BLUESKY_APP_PASSWORD.");
    expect(error.message).not.toContain("Invalid identifier");
    expect(error.detail).toContain("Invalid identifier or password"); // still in the server log
  });
});
