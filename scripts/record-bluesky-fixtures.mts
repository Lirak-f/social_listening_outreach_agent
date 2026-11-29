// Record Bluesky search responses into fixtures/bluesky/<slug>.json.
// Used by adapter tests now, and by the "recorded data" fallback from Phase 2.
//
//   npm run fixtures:bluesky                          (default queries below)
//   npm run fixtures:bluesky -- '"got the keys"'      (your own queries)
//
// Runs with Node's built-in TypeScript support (no extra dependency). Endpoints and limits
// come from src/config/sources.ts, the same settings the adapter uses.
// Uses BLUESKY_HANDLE + BLUESKY_APP_PASSWORD from .env.local if set, else anonymous access.
//
// Fixtures are committed to git, so authors are pseudonymized (D18): DIDs and handles are
// replaced, display names dropped, and @mentions in the text masked.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { sourcesConfig } from "../src/config/sources.ts";

const config = sourcesConfig.bluesky;

// Quoted, so Bluesky matches the phrase rather than the separate words (D18).
const DEFAULT_QUERIES = ['"got the keys"', '"we\'re expecting"', '"closing day"', '"life insurance"'];

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const queries = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_QUERIES;

// A fresh random salt per run, never saved, so a pseudonym cannot be traced back to an account.
// Within one run the same author always gets the same pseudonym (useful for aggregation tests).
const salt = randomBytes(16);
const pseudonym = (did: string) => createHash("sha256").update(salt).update(did).digest("hex").slice(0, 24);

async function getAuth(): Promise<{ base: string; headers: Record<string, string> }> {
  const { BLUESKY_HANDLE: identifier, BLUESKY_APP_PASSWORD: password } = process.env;
  if (!identifier || !password) return { base: config.publicAppViewUrl, headers: {} };
  const res = await fetch(`${config.authServiceUrl}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (!res.ok) throw new Error(`Bluesky login failed (HTTP ${res.status})`);
  const { accessJwt } = (await res.json()) as { accessJwt: string };
  return { base: config.authServiceUrl, headers: { Authorization: `Bearer ${accessJwt}` } };
}

interface RawPost {
  uri: string;
  indexedAt: string;
  author: { did: string; labels?: { val: string }[] };
  record: { text: string; createdAt: string; langs?: string[] };
}

// Keep only the fields the adapter reads, with the author pseudonymized.
function trim(post: RawPost) {
  const id = pseudonym(post.author.did);
  const rkey = post.uri.split("/").pop();
  return {
    uri: `at://did:plc:${id}/app.bsky.feed.post/${rkey}`,
    indexedAt: post.indexedAt,
    author: {
      did: `did:plc:${id}`,
      handle: `user-${id.slice(0, 8)}.bsky.example`,
      labels: (post.author.labels ?? []).map((l) => ({ val: l.val })), // keeps the "bot" label
    },
    record: {
      text: post.record.text.replace(/@[\w.-]+/g, "@someone"), // also catches cut-off handles like "@name..."
      createdAt: post.record.createdAt,
      langs: post.record.langs,
    },
  };
}

const slugify = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const auth = await getAuth();
mkdirSync("fixtures/bluesky", { recursive: true });

for (const query of queries) {
  const params = new URLSearchParams({ q: query, limit: String(sourcesConfig.perQueryLimit), sort: config.sort });
  const res = await fetch(`${auth.base}/xrpc/app.bsky.feed.searchPosts?${params}`, {
    headers: auth.headers,
    signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs),
  });
  if (!res.ok) {
    console.error(`"${query}": HTTP ${res.status}`);
    continue;
  }
  const json = (await res.json()) as { posts: RawPost[] };
  const fixture = {
    query,
    recordedAt: new Date().toISOString(),
    pseudonymized: true,
    response: { posts: json.posts.map(trim) }, // no cursor: fixtures are a single page
  };
  const file = `fixtures/bluesky/${slugify(query)}.json`;
  writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`${file}: ${fixture.response.posts.length} posts`);
}
