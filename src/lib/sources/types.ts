// The shape every source adapter returns, plus the adapter interface itself.
// Adding a source means writing one adapter that returns NormalizedPost[].

// Every value of the database's `platform` enum. "manual" is unused: the manual import page
// was dropped (D39), and the value is kept only so no migration has to rewrite the enum.
export const PLATFORMS = ["bluesky", "youtube", "mastodon", "manual"] as const;
export type Platform = (typeof PLATFORMS)[number];

// The sources the app can search, in the order the UI lists them.
export const SOURCE_PLATFORMS = ["bluesky", "youtube", "mastodon"] as const satisfies readonly Platform[];
export type SourcePlatform = (typeof SOURCE_PLATFORMS)[number];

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
    isBot?: boolean; // the platform marks this account as automated
  };
  lang?: string;
  fromFixture?: boolean; // recorded data, used because the live API failed (D14)
  raw?: unknown; // original payload, for debugging only. Never stored.
}

export interface SearchOptions {
  limit: number;
  since?: Date;
}

export interface SourceAdapter {
  platform: Platform;
  search(query: string, opts: SearchOptions): Promise<NormalizedPost[]>;
  // Turn a recorded API response from fixtures/<platform>/ back into posts (D14).
  parseRecorded(response: unknown): NormalizedPost[];
}

// Thrown by adapters so ingest() can tell a rate limit apart from other failures
// (and fall back to recorded fixtures).
// `message` is short and safe to show in the UI. `detail` holds the raw API response
// body for server logs only.
export class SourceError extends Error {
  constructor(
    public readonly platform: Platform,
    message: string,
    public readonly status?: number,
    public readonly detail?: string,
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

// One key per author, used to group posts by person and to check "do not contact":
// "bluesky:did:plc:..."
export function authorKey(author: { platform: Platform; externalId: string }): string {
  return `${author.platform}:${author.externalId}`;
}
