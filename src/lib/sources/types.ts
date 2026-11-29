// The shape every source adapter returns, plus the adapter interface itself.
// Adding a source means writing one adapter that returns NormalizedPost[].

export const PLATFORMS = ["bluesky", "youtube", "mastodon", "manual"] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface NormalizedPost {
  platform: Platform;
  externalId: string; // unique per platform
  url: string; // link to the original post
  text: string;
  postedAt: Date;
  author: {
    externalId: string;
    handle: string;
    displayName?: string;
    profileUrl?: string;
    bio?: string;
  };
  lang?: string;
  raw?: unknown; // original payload, for debugging only. Never stored.
}

export interface SearchOptions {
  limit: number;
  since?: Date;
}

export interface SourceAdapter {
  platform: Platform;
  search(query: string, opts: SearchOptions): Promise<NormalizedPost[]>;
}

// Thrown by adapters so ingest() can tell a rate limit apart from other failures
// (and, from Phase 2, fall back to recorded fixtures).
export class SourceError extends Error {
  constructor(
    public readonly platform: Platform,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "SourceError";
  }

  get rateLimited(): boolean {
    return this.status === 429;
  }
}

// One key per post, used for dedupe: "bluesky:at://did:plc:.../app.bsky.feed.post/..."
export function postKey(post: { platform: Platform; externalId: string }): string {
  return `${post.platform}:${post.externalId}`;
}
