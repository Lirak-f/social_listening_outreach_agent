// The daily collector (/api/cron/collect). It searches the taxonomy's phrase bank on its own,
// a few event types a day in rotation, so the lead list fills without anyone clicking.
//
// Budget (D27): Groq's free tier analyzes about 650 posts a day, shared with "Fetch fresh"
// and `npm run eval`. The collector analyzes at most the sum of `postsToAnalyze` below.

import type { Platform } from "@/lib/sources/types";

export const collectorConfig = {
  // Event types searched per day. With 10 lead types and 2 a day, each type comes round
  // every 5 days.
  typesPerDay: 2,

  // One ingest() run per source, each with queries that suit it:
  // - "phrases": the phrase bank of the day's event types, quoted (Bluesky, YouTube).
  // - "hashtags": those event types' hashtags (Mastodon reads hashtag timelines only, D32).
  // YouTube is left out: each search costs 100 of its 10,000 daily quota units (D31).
  sources: [
    { platform: "bluesky", queries: "phrases", maxQueries: 12, postsToAnalyze: 32 },
    { platform: "mastodon", queries: "hashtags", maxQueries: 6, postsToAnalyze: 16 },
  ] satisfies { platform: Platform; queries: "phrases" | "hashtags"; maxQueries: number; postsToAnalyze: number }[],

  // Posts fetched per query (the newest ones). Small on purpose: posts reach the LLM in fetch
  // order, so with 20 per query the first two queries used up Bluesky's 32 and the other
  // searches were wasted (measured 2026-11-30: 200 fetched, 32 analyzed). With 5, about
  // 10 queries x 5 = 50 posts, so every query gets a share after dedupe and the pre-filter.
  perQueryLimit: 5,
};
