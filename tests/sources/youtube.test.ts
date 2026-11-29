import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SourceError } from "@/lib/sources/types";
import {
  createYoutubeAdapter,
  normalizeYoutubeComment,
  parseYoutubeResult,
  type YoutubeCommentThread,
} from "@/lib/sources/youtube";

const NOW = new Date("2026-11-29T12:00:00Z");
const FIXTURE_DIR = "fixtures/youtube";

function thread(id: string, publishedAt = "2026-11-28T10:00:00Z", text = "We just closed on our first house!"): YoutubeCommentThread {
  return {
    snippet: {
      videoId: "vid1",
      topLevelComment: {
        id,
        snippet: {
          textOriginal: text,
          authorDisplayName: "@sam",
          authorChannelUrl: "https://www.youtube.com/@sam",
          authorChannelId: { value: "UCsam" },
          publishedAt,
        },
      },
    },
  };
}

describe("normalizeYoutubeComment", () => {
  it("maps a comment to a NormalizedPost with a link to the comment", () => {
    expect(normalizeYoutubeComment(thread("c1"))).toMatchObject({
      platform: "youtube",
      externalId: "c1",
      url: "https://www.youtube.com/watch?v=vid1&lc=c1",
      text: "We just closed on our first house!",
      author: { externalId: "UCsam", handle: "sam", profileUrl: "https://www.youtube.com/@sam" },
    });
  });
});

describe("parseYoutubeResult", () => {
  it("skips comments in the wrong shape and comments older than the cutoff", () => {
    const posts = parseYoutubeResult(
      { videos: [{ videoId: "vid1", comments: [thread("new"), thread("old", "2026-09-01T00:00:00Z"), { broken: true }] }] },
      Date.parse("2026-10-30T12:00:00Z"),
    );
    expect(posts.map((p) => p.externalId)).toEqual(["new"]);
  });

  it.each(readdirSync(FIXTURE_DIR))("parses every comment in the recorded fixture %s", (file) => {
    const fixture = JSON.parse(readFileSync(`${FIXTURE_DIR}/${file}`, "utf8"));
    const total = fixture.response.videos.reduce((n: number, v: { comments: unknown[] }) => n + v.comments.length, 0);
    const posts = parseYoutubeResult(fixture.response);
    expect(posts).toHaveLength(total);
    for (const post of posts) {
      expect(post.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+&lc=rec-[0-9a-f]+$/);
      expect(post.author.handle).toMatch(/^user-[0-9a-f]{8}$/); // pseudonymized
    }
  });
});

// A fake YouTube API: answers search and commentThreads, and records what was called.
function fakeYoutube(handlers: { search?: () => Response; comments?: (videoId: string) => Response }) {
  const calls: URL[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.endsWith("/search")) {
      return handlers.search?.() ?? json({ items: [{ id: { videoId: "vid1" } }, { id: { videoId: "vid2" } }] });
    }
    return handlers.comments?.(url.searchParams.get("videoId")!) ?? json({ items: [thread("c1")] });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const apiError = (status: number, reason: string) => json({ error: { code: status, errors: [{ reason }] } }, status);

describe("createYoutubeAdapter", () => {
  const adapter = (fetchFn: typeof fetch) => createYoutubeAdapter({ fetchFn, apiKey: "key", now: () => NOW });

  it("searches videos once, then reads each video's comments", async () => {
    const { fetchFn, calls } = fakeYoutube({ comments: (id) => json({ items: [thread(`c-${id}`)] }) });

    const posts = await adapter(fetchFn).search('"first time home buyer"', { limit: 50 });

    expect(posts.map((p) => p.externalId)).toEqual(["c-vid1", "c-vid2"]);
    expect(calls.map((c) => c.pathname.split("/").pop())).toEqual(["search", "commentThreads", "commentThreads"]);
    expect(calls[0].searchParams.get("q")).toBe('"first time home buyer"');
    expect(calls[0].searchParams.get("relevanceLanguage")).toBe("en");
    expect(calls[1].searchParams.get("order")).toBe("time");
  });

  it("drops comments older than 30 days and respects the limit", async () => {
    const { fetchFn } = fakeYoutube({
      comments: () => json({ items: [thread("a"), thread("b"), thread("old", "2026-09-01T00:00:00Z")] }),
    });
    const posts = await adapter(fetchFn).search("baby", { limit: 3 });
    // 2 videos with 2 recent comments each, cut at 3. The fake gives both videos the same ids.
    expect(posts.map((p) => p.externalId)).toEqual(["a", "b", "a"]);
    expect(posts.some((p) => p.externalId === "old")).toBe(false);
  });

  it("reuses the video list for the same query, saving search quota", async () => {
    const { fetchFn, calls } = fakeYoutube({});
    const youtube = adapter(fetchFn);
    await youtube.search("baby", { limit: 10 });
    await youtube.search("baby", { limit: 10 });
    expect(calls.filter((c) => c.pathname.endsWith("/search"))).toHaveLength(1);
  });

  it("skips a video with comments turned off", async () => {
    const { fetchFn } = fakeYoutube({
      comments: (id) => (id === "vid1" ? apiError(403, "commentsDisabled") : json({ items: [thread("c2")] })),
    });
    const posts = await adapter(fetchFn).search("baby", { limit: 10 });
    expect(posts.map((p) => p.externalId)).toEqual(["c2"]);
  });

  it("reports a used-up quota as a rate limit", async () => {
    const { fetchFn } = fakeYoutube({ search: () => apiError(403, "quotaExceeded") });
    const error = await adapter(fetchFn).search("baby", { limit: 10 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).rateLimited).toBe(true);
    expect((error as SourceError).message).toBe("YouTube daily quota reached. Try again tomorrow.");
  });

  it("says what to set when there is no API key", async () => {
    const { fetchFn, calls } = fakeYoutube({});
    const youtube = createYoutubeAdapter({ fetchFn, apiKey: "" });
    await expect(youtube.search("baby", { limit: 10 })).rejects.toThrow(/YOUTUBE_API_KEY/);
    expect(calls).toHaveLength(0);
  });

  it("reads recorded data without the age filter", () => {
    const youtube = adapter(fakeYoutube({}).fetchFn);
    const posts = youtube.parseRecorded({ videos: [{ videoId: "v", comments: [thread("old", "2025-01-01T00:00:00Z")] }] });
    expect(posts).toHaveLength(1);
  });
});
