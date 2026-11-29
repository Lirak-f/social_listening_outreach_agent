// Source settings. Change limits and endpoints here, not in the adapters.

import type { Platform } from "@/lib/sources/types";

export const sourcesConfig = {
  // Sources used when the caller does not choose any.
  defaultSources: ["bluesky"] as Platform[],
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
};
