// Record Mastodon hashtag timelines into fixtures/mastodon/<slug>.json.
// Used by adapter tests and by the "recorded data" fallback (D14, D29).
//
//   npm run fixtures:mastodon                        (default queries below)
//   npm run fixtures:mastodon -- '"got the keys"'    (your own queries)
//
// No login needed. Each query becomes hashtags exactly as in the adapter (src/lib/sources/hashtags.ts),
// and each hashtag is read on each instance from MASTODON_INSTANCES (or the defaults).
//
// Fixtures are committed to git, so authors are pseudonymized (D18): account names, links and
// post ids (which contain the username) are replaced, display names dropped, and @mentions
// masked. Authors who opted out of search indexing are left out, as in the adapter (D32).
// Explicit adult spam (common under #pregnant) is left out too: the repository is public.
// The post text is unchanged, so a determined person could still search for it.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { sourcesConfig } from "../src/config/sources.ts";
import { hashtagsForQuery } from "../src/lib/sources/hashtags.ts";

const config = sourcesConfig.mastodon;
const DEFAULT_QUERIES = ['"got the keys"', '"we\'re expecting"', '"launched my own"', '"life insurance"'];

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const instances = (process.env.MASTODON_INSTANCES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (instances.length === 0) instances.push(...config.defaultInstances);
const queries = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_QUERIES;

// A fresh random salt per run, never saved, so a pseudonym cannot be traced back to an account.
const salt = randomBytes(16);
const hash = (value: string) => createHash("sha256").update(salt).update(value).digest("hex");

interface RawStatus {
  uri: string;
  created_at: string;
  content: string;
  spoiler_text?: string;
  language?: string | null;
  account: { url: string; bot?: boolean; noindex?: boolean | null; indexable?: boolean | null };
}

// Mentions are links to profiles: replace the whole link, then any plain @name left.
const maskMentions = (html: string) =>
  html
    .replace(/<span class="h-card"[^>]*>.*?<\/span><\/span>|<a [^>]*class="[^"]*mention[^"]*"[^>]*>.*?<\/a>/g, "@someone")
    .replace(/@[\w.-]+(@[\w.-]+)?/g, "@someone");

// Keep only the fields the adapter reads, with the author pseudonymized.
function trim(status: RawStatus) {
  const author = hash(status.account.url).slice(0, 8);
  const post = hash(status.uri).slice(0, 16);
  return {
    uri: `https://mastodon.example/users/user-${author}/statuses/${post}`,
    url: `https://mastodon.example/@user-${author}/${post}`,
    created_at: status.created_at,
    content: maskMentions(status.content),
    spoiler_text: status.spoiler_text ?? "",
    language: status.language ?? null,
    account: {
      acct: `user-${author}@mastodon.example`,
      url: `https://mastodon.example/@user-${author}`,
      bot: status.account.bot ?? false,
    },
  };
}

const optedOut = (s: RawStatus) => s.account.noindex === true || s.account.indexable === false;
const explicit = (s: RawStatus) =>
  // "18+" needs its own pattern: \b does not match after a "+".
  /\b18\+|\b(nsfw|porn|sex|nudes?|striptease|onlyfans|fetlife)\b/i.test(`${s.spoiler_text ?? ""} ${s.content}`);
const slugify = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const oldest = Date.now() - config.maxPostAgeDays * 24 * 60 * 60 * 1000;
mkdirSync("fixtures/mastodon", { recursive: true });

for (const query of queries) {
  const tags = hashtagsForQuery(query, config.hashtagsPerQuery);
  const byUri = new Map<string, RawStatus>();
  for (const instance of instances) {
    for (const tag of tags) {
      const res = await fetch(`https://${instance}/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=${config.pageSize}`, {
        signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs),
      });
      if (!res.ok) {
        console.error(`${instance} #${tag}: HTTP ${res.status}`);
        continue;
      }
      for (const status of (await res.json()) as RawStatus[]) {
        if (!optedOut(status) && !explicit(status) && Date.parse(status.created_at) >= oldest) {
          byUri.set(status.uri, status);
        }
      }
    }
  }
  const statuses = [...byUri.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, sourcesConfig.perQueryLimit)
    .map(trim);
  const fixture = { query, hashtags: tags, recordedAt: new Date().toISOString(), pseudonymized: true, response: { statuses } };
  const file = `fixtures/mastodon/${slugify(query)}.json`;
  writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`${file}: #${tags.join(" #")} -> ${statuses.length} posts`);
}
