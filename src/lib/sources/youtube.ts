// YouTube adapter: find videos about a life event, then read their comments (official API).
// search.list: https://developers.google.com/youtube/v3/docs/search/list
// commentThreads.list: https://developers.google.com/youtube/v3/docs/commentThreads/list
//
// The signal is usually in the comments ("we close next month!") on videos about the event,
// so a comment does not need to contain the keyword. Needs YOUTUBE_API_KEY.

import { z } from "zod";
import { sourcesConfig } from "@/config/sources";
import { daysBefore } from "@/lib/utils/time";
import { SourceError, type NormalizedPost, type SearchOptions, type SourceAdapter } from "./types";

const config = sourcesConfig.youtube;

// Only the fields we use. zod drops everything else.
const CommentThread = z.object({
  snippet: z.object({
    videoId: z.string(),
    topLevelComment: z.object({
      id: z.string(),
      snippet: z.object({
        textOriginal: z.string(),
        authorDisplayName: z.string(), // "@handle" on current accounts
        authorChannelUrl: z.string().optional(),
        authorChannelId: z.object({ value: z.string() }).optional(),
        publishedAt: z.string(),
      }),
    }),
  }),
});
export type YoutubeCommentThread = z.infer<typeof CommentThread>;

// What one search returns, and what a fixture stores: the videos found and their comments.
const SearchResult = z.object({
  videos: z.array(z.object({ videoId: z.string(), comments: z.array(z.unknown()) })),
});
export type YoutubeSearchResult = z.infer<typeof SearchResult>;

const SearchListResponse = z.object({
  items: z.array(z.object({ id: z.object({ videoId: z.string().optional() }) })),
});
const CommentThreadsResponse = z.object({ items: z.array(z.unknown()) });

/** Turn one top-level comment into our NormalizedPost shape. */
export function normalizeYoutubeComment(thread: YoutubeCommentThread): NormalizedPost {
  const { videoId, topLevelComment } = thread.snippet;
  const c = topLevelComment.snippet;
  return {
    platform: "youtube",
    externalId: topLevelComment.id,
    // A comment link: the video opens with this comment pinned at the top.
    url: `https://www.youtube.com/watch?v=${videoId}&lc=${topLevelComment.id}`,
    text: c.textOriginal,
    postedAt: new Date(c.publishedAt),
    author: {
      externalId: c.authorChannelId?.value ?? c.authorChannelUrl ?? c.authorDisplayName,
      handle: c.authorDisplayName.replace(/^@/, ""),
      profileUrl: c.authorChannelUrl,
    },
  };
}

/**
 * Parse a search result (live or recorded) into posts. Comments that do not match the
 * expected shape, have no usable date, or are older than `oldest` are skipped.
 */
export function parseYoutubeResult(json: unknown, oldest = 0): NormalizedPost[] {
  const posts: NormalizedPost[] = [];
  for (const video of SearchResult.parse(json).videos) {
    for (const item of video.comments) {
      const thread = CommentThread.safeParse(item);
      if (!thread.success) continue;
      const post = normalizeYoutubeComment(thread.data);
      const time = post.postedAt.getTime();
      if (!Number.isNaN(time) && time >= oldest) posts.push(post);
    }
  }
  return posts;
}

/** The reason in a YouTube error body, e.g. "quotaExceeded" or "commentsDisabled". */
function errorReason(body: string): string | undefined {
  try {
    return (JSON.parse(body) as { error?: { errors?: { reason?: string }[] } }).error?.errors?.[0]?.reason;
  } catch {
    return undefined;
  }
}

interface YoutubeAdapterOptions {
  fetchFn?: typeof fetch; // swapped in tests
  apiKey?: string;
  now?: () => Date;
}

export function createYoutubeAdapter(options: YoutubeAdapterOptions = {}): SourceAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const apiKey = options.apiKey ?? process.env.YOUTUBE_API_KEY;
  const now = options.now ?? (() => new Date());
  const videoCache = new Map<string, { videoIds: string[]; expiresAt: number }>();

  async function call(endpoint: string, params: Record<string, string>): Promise<unknown> {
    if (!apiKey) throw new SourceError("youtube", "YouTube is not set up. Set YOUTUBE_API_KEY.");
    const url = `${config.baseUrl}/${endpoint}?${new URLSearchParams({ ...params, key: apiKey })}`;
    const res = await fetchFn(url, { signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs) });
    if (res.ok) return res.json();

    const body = (await res.text()).slice(0, 500);
    const reason = errorReason(body);
    // YouTube answers 403 when the daily quota is used up. Report it as a rate limit (429),
    // so ingest() treats it like one and falls back to recorded data.
    if (reason === "quotaExceeded" || reason === "rateLimitExceeded" || res.status === 429) {
      throw new SourceError("youtube", "YouTube daily quota reached. Try again tomorrow.", 429, body);
    }
    throw new SourceError("youtube", `YouTube ${endpoint} failed (HTTP ${res.status}).`, res.status, body);
  }

  async function findVideos(query: string): Promise<string[]> {
    const cached = videoCache.get(query);
    if (cached && cached.expiresAt > Date.now()) return cached.videoIds;
    const json = SearchListResponse.parse(
      await call("search", {
        part: "id",
        type: "video",
        q: query,
        maxResults: String(config.videosPerQuery),
        order: config.searchOrder,
        relevanceLanguage: config.relevanceLanguage,
      }),
    );
    const videoIds = json.items.flatMap((item) => (item.id.videoId ? [item.id.videoId] : []));
    videoCache.set(query, { videoIds, expiresAt: Date.now() + config.videoCacheHours * 60 * 60 * 1000 });
    return videoIds;
  }

  async function readComments(videoId: string): Promise<unknown[]> {
    try {
      const json = await call("commentThreads", {
        part: "snippet",
        videoId,
        maxResults: String(config.commentsPerVideo),
        order: config.commentOrder,
        textFormat: "plainText",
      });
      return CommentThreadsResponse.parse(json).items;
    } catch (error) {
      // One video with comments turned off must not fail the whole search.
      if (error instanceof SourceError && errorReason(error.detail ?? "") === "commentsDisabled") return [];
      throw error;
    }
  }

  return {
    platform: "youtube",
    // No age filter on recorded data: a fixture would otherwise be empty a month after recording.
    parseRecorded: (response) => parseYoutubeResult(response),
    async search(query: string, opts: SearchOptions): Promise<NormalizedPost[]> {
      const videos: YoutubeSearchResult["videos"] = [];
      for (const videoId of await findVideos(query)) {
        videos.push({ videoId, comments: await readComments(videoId) });
      }
      const oldest = Math.max(daysBefore(now(), config.maxCommentAgeDays).getTime(), opts.since?.getTime() ?? 0);
      return parseYoutubeResult({ videos }, oldest).slice(0, opts.limit);
    },
  };
}
