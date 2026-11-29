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

/** Parse one searchPosts response. Posts that do not match the expected shape are skipped. */
export function parseSearchResponse(json: unknown): { posts: NormalizedPost[]; cursor?: string } {
  const response = SearchResponse.parse(json);
  const posts: NormalizedPost[] = [];
  for (const item of response.posts) {
    const view = PostView.safeParse(item);
    if (view.success) posts.push(normalizeBlueskyPost(view.data));
  }
  return { posts, cursor: response.cursor };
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

  async function call(url: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetchFn(url, {
      ...init,
      signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      throw new SourceError("bluesky", `Bluesky ${res.status}: ${body}`, res.status);
    }
    return res.json();
  }

  async function getToken(): Promise<string> {
    if (session && session.expiresAt > Date.now()) return session.token;
    const json = await call(`${config.authServiceUrl}/xrpc/com.atproto.server.createSession`, {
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
        await call(`${config.publicAppViewUrl}/xrpc/app.bsky.feed.searchPosts?${params}`),
      );
    }

    const url = `${config.authServiceUrl}/xrpc/app.bsky.feed.searchPosts?${params}`;
    try {
      return parseSearchResponse(
        await call(url, { headers: { Authorization: `Bearer ${await getToken()}` } }),
      );
    } catch (error) {
      // An expired token: log in again and retry once.
      const expired =
        error instanceof SourceError &&
        (error.status === 401 || error.message.includes("ExpiredToken"));
      if (expired && session) {
        session = undefined;
        return parseSearchResponse(
          await call(url, { headers: { Authorization: `Bearer ${await getToken()}` } }),
        );
      }
      throw error;
    }
  }

  return {
    platform: "bluesky",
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
