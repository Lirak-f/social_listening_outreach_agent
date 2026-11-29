// Record YouTube searches (videos + their comments) into fixtures/youtube/<slug>.json.
// Used by adapter tests and by the "recorded data" fallback (D14, D29).
//
//   npm run fixtures:youtube                                  (default queries below)
//   npm run fixtures:youtube -- '"first time home buyer"'     (your own queries)
//
// Needs YOUTUBE_API_KEY in .env.local. Each query costs 100 quota units for the search plus
// 1 per video. Settings come from src/config/sources.ts, the same ones the adapter uses.
//
// Fixtures are committed to git, so commenters are pseudonymized (D18): channel ids, names,
// channel links and comment ids are replaced, and @mentions in the text are masked. Video ids
// are kept so the fixtures still point at real videos. The comment text itself is unchanged,
// so a determined person could still find it on YouTube. Same trade-off as for Bluesky.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { sourcesConfig } from "../src/config/sources.ts";

const config = sourcesConfig.youtube;
const DEFAULT_QUERIES = ['"got the keys"', '"we\'re expecting"', '"first time home buyer"', '"life insurance"'];

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const apiKey = process.env.YOUTUBE_API_KEY;
if (!apiKey) throw new Error("Set YOUTUBE_API_KEY in .env.local");
const queries = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_QUERIES;

// A fresh random salt per run, never saved, so a pseudonym cannot be traced back to an account.
const salt = randomBytes(16);
const hash = (value: string) => createHash("sha256").update(salt).update(value).digest("hex");

async function call(endpoint: string, params: Record<string, string>) {
  const url = `${config.baseUrl}/${endpoint}?${new URLSearchParams({ ...params, key: apiKey! })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs) });
  if (!res.ok) throw new Error(`${endpoint}: HTTP ${res.status}`); // no body: the URL holds the key
  return res.json();
}

interface RawThread {
  snippet: {
    videoId: string;
    topLevelComment: {
      id: string;
      snippet: {
        textOriginal: string;
        authorDisplayName: string;
        authorChannelId?: { value: string };
        publishedAt: string;
      };
    };
  };
}

// Keep only the fields the adapter reads, with the commenter pseudonymized.
function trim(thread: RawThread) {
  const c = thread.snippet.topLevelComment.snippet;
  const author = hash(c.authorChannelId?.value ?? c.authorDisplayName);
  const name = `user-${author.slice(0, 8)}`;
  return {
    snippet: {
      videoId: thread.snippet.videoId,
      topLevelComment: {
        id: `rec-${hash(thread.snippet.topLevelComment.id).slice(0, 20)}`,
        snippet: {
          textOriginal: c.textOriginal.replace(/@[\w.-]+/g, "@someone"),
          authorDisplayName: `@${name}`,
          authorChannelUrl: `https://www.youtube.com/@${name}`,
          authorChannelId: { value: `UC${author.slice(0, 22)}` },
          publishedAt: c.publishedAt,
        },
      },
    },
  };
}

const slugify = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const oldest = Date.now() - config.maxCommentAgeDays * 24 * 60 * 60 * 1000;
mkdirSync("fixtures/youtube", { recursive: true });

for (const query of queries) {
  try {
    const search = (await call("search", {
      part: "id",
      type: "video",
      q: query,
      maxResults: String(config.videosPerQuery),
      order: config.searchOrder,
      relevanceLanguage: config.relevanceLanguage,
    })) as { items: { id: { videoId?: string } }[] };

    const videos: { videoId: string; comments: ReturnType<typeof trim>[] }[] = [];
    let kept = 0;
    for (const { id } of search.items) {
      if (!id.videoId || kept >= sourcesConfig.perQueryLimit) continue;
      let threads: RawThread[] = [];
      try {
        const json = (await call("commentThreads", {
          part: "snippet",
          videoId: id.videoId,
          maxResults: String(config.commentsPerVideo),
          order: config.commentOrder,
          textFormat: "plainText",
        })) as { items: RawThread[] };
        threads = json.items;
      } catch {
        // Comments turned off on this video: record it with none.
      }
      // Only recent comments, as the live adapter uses, up to the per-query limit.
      const recent = threads
        .filter((t) => Date.parse(t.snippet.topLevelComment.snippet.publishedAt) >= oldest)
        .slice(0, sourcesConfig.perQueryLimit - kept);
      kept += recent.length;
      videos.push({ videoId: id.videoId, comments: recent.map(trim) });
    }

    const fixture = { query, recordedAt: new Date().toISOString(), pseudonymized: true, response: { videos } };
    const file = `fixtures/youtube/${slugify(query)}.json`;
    writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
    console.log(`${file}: ${videos.length} videos, ${kept} comments`);
  } catch (error) {
    console.error(`"${query}": ${error instanceof Error ? error.message : error}`);
  }
}
