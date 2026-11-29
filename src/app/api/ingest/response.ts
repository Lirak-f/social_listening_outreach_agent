// The JSON shape /api/ingest returns, shared by the route and the "Fetch fresh" form.

import type { IngestResult, SourceFailure } from "@/lib/pipeline/ingest";
import type { NormalizedPost, Platform } from "@/lib/sources/types";

export interface IngestPostJson {
  platform: Platform;
  externalId: string;
  url: string;
  text: string;
  postedAt: string; // ISO date
  lang?: string;
  author: { handle: string; displayName?: string; profileUrl?: string };
}

export interface IngestResponseJson {
  queries: string[];
  sources: Platform[];
  fetched: number;
  duplicates: number;
  alreadySeen: number;
  posts: IngestPostJson[];
  errors: SourceFailure[];
}

// Drop `raw` and internal ids. The browser only needs what it shows.
function toPostJson(post: NormalizedPost): IngestPostJson {
  return {
    platform: post.platform,
    externalId: post.externalId,
    url: post.url,
    text: post.text,
    postedAt: post.postedAt.toISOString(),
    lang: post.lang,
    author: {
      handle: post.author.handle,
      displayName: post.author.displayName,
      profileUrl: post.author.profileUrl,
    },
  };
}

export function toIngestResponse(result: IngestResult): IngestResponseJson {
  return { ...result, posts: result.posts.map(toPostJson) };
}
