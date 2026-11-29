// Bluesky adapter: keyword search with app.bsky.feed.searchPosts (official API).
// https://docs.bsky.app/docs/api/app-bsky-feed-search-posts
//
// Auth: if BLUESKY_HANDLE and BLUESKY_APP_PASSWORD are set, we log in with
// com.atproto.server.createSession and send the access token. Otherwise we call the
// public AppView without a token (see sourcesConfig.bluesky and DECISIONS.md D18).

import { z } from "zod";
import { sourcesConfig } from "@/config/sources";
import { SourceError, type NormalizedPost, type SearchOptions, type SourceAdapter } from "./types";

const config = sourcesConfig.bluesky;

// Only the fields we use. zod drops everything else.
const PostView = z.object({
  uri: z.string(), // at://did:plc:abc/app.bsky.feed.post/3kxyz
  indexedAt: z.string(),
  author: z.object({
    did: z.string(),
    handle: z.string(),
    displayName: z.string().optional(),
    labels: z.array(z.object({ val: z.string() })).optional(),
  }),
  record: z.object({
    text: z.string(),
    createdAt: z.string(),
    langs: z.array(z.string()).optional(),
  }),
});
export type BlueskyPostView = z.infer<typeof PostView>;

const SearchResponse = z.object({
  posts: z.array(z.unknown()), // each post is checked on its own, see parseSearchResponse
  cursor: z.string().optional(),
});

const SessionResponse = z.object({ accessJwt: z.string() });

/** Turn one Bluesky post into our NormalizedPost shape. */
export function normalizeBlueskyPost(view: BlueskyPostView): NormalizedPost {
  const rkey = view.uri.split("/").pop() ?? "";
  // Accounts with a broken handle show "handle.invalid". Links still work with the DID.
  const profileId = view.author.handle === "handle.invalid" ? view.author.did : view.author.handle;
  const profileUrl = `https://bsky.app/profile/${profileId}`;

  return {
    platform: "bluesky",
    externalId: view.uri,
    url: `${profileUrl}/post/${rkey}`,
    text: view.record.text,
    postedAt: pickPostedAt(view.record.createdAt, view.indexedAt),
    author: {
      externalId: view.author.did,
      handle: view.author.handle,
      displayName: view.author.displayName || undefined,
      profileUrl,
      // Accounts can label themselves "bot". Cheap and reliable, so the pre-filter uses it.
      isBot: view.author.labels?.some((label) => label.val === "bot") || undefined,
    },
    lang: view.record.langs?.[0],
    raw: view,
  };
}

/**
 * createdAt is set by the author's app, so it can be missing, invalid or in the future.
 * indexedAt is set by Bluesky. Use createdAt unless it is unusable or later than indexedAt.
 */
function pickPostedAt(createdAt: string, indexedAt: string): Date {
  const created = new Date(createdAt);
  const indexed = new Date(indexedAt);
  if (Number.isNaN(created.getTime())) return indexed;
  if (!Number.isNaN(indexed.getTime()) && created > indexed) return indexed;
  return created;
}

/**
 * Parse one searchPosts response. Posts that do not match the expected shape, or have
 * no usable date at all, are skipped, so one odd post cannot break the whole search.
 */
export function parseSearchResponse(json: unknown): { posts: NormalizedPost[]; cursor?: string } {
  const response = SearchResponse.parse(json);
  const posts: NormalizedPost[] = [];
  for (const item of response.posts) {
    const view = PostView.safeParse(item);
    if (!view.success) continue;
    const post = normalizeBlueskyPost(view.data);
    if (!Number.isNaN(post.postedAt.getTime())) posts.push(post);
  }
  return { posts, cursor: response.cursor };
}

/** A short message for the UI. The raw response body goes to the server log instead. */
function failureMessage(action: string, status: number): string {
  if (status === 429) return `${action} was rate limited. Try again later.`;
  if (action === "Bluesky login" && (status === 400 || status === 401)) {
    return "Bluesky login failed. Check BLUESKY_HANDLE and BLUESKY_APP_PASSWORD.";
  }
  return `${action} failed (HTTP ${status}).`;
}

interface BlueskyAdapterOptions {
  fetchFn?: typeof fetch; // swapped in tests
  handle?: string;
  appPassword?: string;
}

export function createBlueskyAdapter(options: BlueskyAdapterOptions = {}): SourceAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const handle = options.handle ?? process.env.BLUESKY_HANDLE;
  const appPassword = options.appPassword ?? process.env.BLUESKY_APP_PASSWORD;
  const useAuth = Boolean(handle && appPassword);

  // Kept in memory so one server instance logs in once, not on every search.
  let session: { token: string; expiresAt: number } | undefined;

  // `action` names the step for the error message: "Bluesky login" or "Bluesky search".
  async function call(action: string, url: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetchFn(url, {
      ...init,
      signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      throw new SourceError("bluesky", failureMessage(action, res.status), res.status, body);
    }
    return res.json();
  }

  async function getToken(): Promise<string> {
    if (session && session.expiresAt > Date.now()) return session.token;
    const json = await call("Bluesky login", `${config.authServiceUrl}/xrpc/com.atproto.server.createSession`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: handle, password: appPassword }),
    });
    const { accessJwt } = SessionResponse.parse(json);
    session = { token: accessJwt, expiresAt: Date.now() + config.sessionTtlMinutes * 60_000 };
    return accessJwt;
  }

  async function searchPage(query: string, limit: number, since?: Date, cursor?: string) {
    const params = new URLSearchParams({ q: query, limit: String(limit), sort: config.sort });
    if (since) params.set("since", since.toISOString());
    if (cursor) params.set("cursor", cursor);

    if (!useAuth) {
      return parseSearchResponse(
        await call("Bluesky search", `${config.publicAppViewUrl}/xrpc/app.bsky.feed.searchPosts?${params}`),
      );
    }

    const url = `${config.authServiceUrl}/xrpc/app.bsky.feed.searchPosts?${params}`;
    const authedSearch = async () =>
      parseSearchResponse(
        await call("Bluesky search", url, { headers: { Authorization: `Bearer ${await getToken()}` } }),
      );
    try {
      return await authedSearch();
    } catch (error) {
      // An expired token: log in again and retry once.
      const expired =
        error instanceof SourceError &&
        (error.status === 401 || Boolean(error.detail?.includes("ExpiredToken")));
      if (expired && session) {
        session = undefined;
        return authedSearch();
      }
      throw error;
    }
  }

  return {
    platform: "bluesky",
    // Fixtures hold a raw searchPosts response (see scripts/record-bluesky-fixtures.mts).
    parseRecorded: (response) => parseSearchResponse(response).posts,
    async search(query: string, opts: SearchOptions): Promise<NormalizedPost[]> {
      const results: NormalizedPost[] = [];
      let cursor: string | undefined;
      // Page through results until we have `limit` posts or Bluesky has no more.
      while (results.length < opts.limit) {
        const pageSize = Math.min(config.pageSize, opts.limit - results.length);
        const page = await searchPage(query, pageSize, opts.since, cursor);
        results.push(...page.posts);
        // Anonymous access cannot page (cursor requests get 403), so stop after one page.
        if (!useAuth || !page.cursor || page.posts.length === 0) break;
        cursor = page.cursor;
      }
      return results.slice(0, opts.limit);
    },
  };
}
