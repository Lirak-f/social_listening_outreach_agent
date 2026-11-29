// Record Bluesky search responses into fixtures/bluesky/<slug>.json.
// Used by adapter tests now, and by the "recorded data" fallback from Phase 2.
//
//   npm run fixtures:bluesky                       (default queries below)
//   npm run fixtures:bluesky -- "\"got the keys\""  (your own queries)
//
// Plain JavaScript on purpose, so it runs with Node alone. It only fetches and trims;
// all parsing lives in src/lib/sources/bluesky.ts.
// Uses BLUESKY_HANDLE + BLUESKY_APP_PASSWORD from .env.local if set, else anonymous access.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";

// Quoted, so Bluesky matches the phrase rather than the separate words (D18).
const DEFAULT_QUERIES = ['"got the keys"', '"we\'re expecting"', '"closing day"', '"life insurance"'];
const LIMIT = 25;

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const queries = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_QUERIES;

async function getAuth() {
  const { BLUESKY_HANDLE: identifier, BLUESKY_APP_PASSWORD: password } = process.env;
  if (!identifier || !password) return { base: "https://api.bsky.app", headers: {} };
  const res = await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (!res.ok) throw new Error(`Login failed: ${res.status} ${await res.text()}`);
  const { accessJwt } = await res.json();
  return { base: "https://bsky.social", headers: { Authorization: `Bearer ${accessJwt}` } };
}

// Keep only the fields the adapter reads. Avatars, counts and embeds are dropped
// so the fixture holds as little personal data as possible.
function trim(post) {
  return {
    uri: post.uri,
    indexedAt: post.indexedAt,
    author: {
      did: post.author.did,
      handle: post.author.handle,
      displayName: post.author.displayName,
      labels: (post.author.labels ?? []).map((l) => ({ val: l.val })),
    },
    record: {
      text: post.record.text,
      createdAt: post.record.createdAt,
      langs: post.record.langs,
    },
  };
}

const slugify = (q) => q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const auth = await getAuth();
mkdirSync("fixtures/bluesky", { recursive: true });

for (const query of queries) {
  const params = new URLSearchParams({ q: query, limit: String(LIMIT), sort: "latest" });
  const res = await fetch(`${auth.base}/xrpc/app.bsky.feed.searchPosts?${params}`, {
    headers: auth.headers,
  });
  if (!res.ok) {
    console.error(`"${query}": ${res.status} ${await res.text()}`);
    continue;
  }
  const json = await res.json();
  const fixture = {
    query,
    recordedAt: new Date().toISOString(),
    response: { posts: json.posts.map(trim) }, // no cursor: fixtures are a single page
  };
  const file = `fixtures/bluesky/${slugify(query)}.json`;
  writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`${file}: ${fixture.response.posts.length} posts`);
}
