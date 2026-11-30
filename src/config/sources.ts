// Source settings. Change limits and endpoints here, not in the adapters.

import type { Platform } from "@/lib/sources/types";

export const sourcesConfig = {
  // Sources used when the caller does not choose any.
  defaultSources: ["bluesky"] as Platform[],
  // Keywords already filled in the "Find new leads" box. Each one is searched as an exact phrase.
  defaultKeywords: ["A new baby", "Buying a house", "Losing a parent", "Starting a business"],
  // Cap on posts per source per query (ARCHITECTURE.md section 3).
  perQueryLimit: 50,
  // Most keywords accepted in one run, so one click cannot burn a day's API quota.
  maxQueriesPerRun: 10,
  // Give up on a slow API call after this long.
  requestTimeoutMs: 10_000,

  bluesky: {
    // With an app password we log in here and search through it (the documented route).
    authServiceUrl: "https://bsky.social",
    // Without one we search the public AppView anonymously. This worked when tested
    // on 2026-11-29 but is not guaranteed, so set an app password for real use (D18).
    // Anonymous search returns the first page only: a request with a cursor gets 403.
    publicAppViewUrl: "https://api.bsky.app",
    sort: "latest" as const,
    pageSize: 100, // API maximum per request
    // Access tokens last about two hours. Refresh well before that.
    sessionTtlMinutes: 90,
  },

  youtube: {
    // YouTube Data API v3, with YOUTUBE_API_KEY. https://developers.google.com/youtube/v3
    baseUrl: "https://www.googleapis.com/youtube/v3",
    // search.list is the scarce call: 100 quota units each, about 100 searches a day on the
    // default quota. commentThreads.list costs 1 unit. So: few videos, many comments.
    videosPerQuery: 5,
    commentsPerVideo: 100, // API maximum per request, same 1-unit cost
    searchOrder: "relevance" as const,
    relevanceLanguage: "en", // English only for now (D26)
    // Newest comments first, and skip old ones: they add almost nothing to a score
    // (scoringConfig.windowDays) and would only spend LLM budget.
    commentOrder: "time" as const,
    maxCommentAgeDays: 30,
    // Reuse a query's video list for this long, to save search quota. In memory, so it only
    // helps within one running server instance.
    videoCacheHours: 6,
  },

  mastodon: {
    // Public hashtag timelines, no login: GET /api/v1/timelines/tag/:hashtag.
    // Instances come from MASTODON_INSTANCES (comma-separated), or these.
    defaultInstances: ["mastodon.social", "mastodon.online"],
    pageSize: 40, // API maximum per request
    // Calls per query = instances x hashtags, so keep both small.
    hashtagsPerQuery: 3,
    // Skip old posts before the LLM, as for YouTube (D31).
    maxPostAgeDays: 30,
  },
};
