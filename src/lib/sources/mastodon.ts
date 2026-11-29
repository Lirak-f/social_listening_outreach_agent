// Mastodon adapter: public hashtag timelines, no login.
// https://docs.joinmastodon.org/methods/timelines/#tag
//
// Full-text search needs a login, so a query is turned into hashtags (./hashtags.ts) and each
// hashtag timeline is read on each configured instance. Authors who opted out of search
// indexing are skipped (D32).

import { z } from "zod";
import { sourcesConfig } from "@/config/sources";
import { hashtagsForQuery } from "./hashtags";
import { daysBefore } from "@/lib/utils/time";
import { SourceError, type NormalizedPost, type SearchOptions, type SourceAdapter } from "./types";

const config = sourcesConfig.mastodon;

// Only the fields we use. zod drops everything else.
const Status = z.object({
  uri: z.string(), // global ActivityPub id: the same post has the same uri on every instance
  url: z.string().nullish(),
  created_at: z.string(),
  content: z.string(), // HTML
  spoiler_text: z.string().optional(), // the content warning, if any
  language: z.string().nullish(),
  account: z.object({
    acct: z.string(), // "name" for local accounts, "name@other.server" for remote ones
    url: z.string(),
    display_name: z.string().optional(),
    bot: z.boolean().optional(),
    noindex: z.boolean().nullish(), // opted out of search engines
    indexable: z.boolean().nullish(), // false: did not opt in to search indexing
  }),
});
export type MastodonStatus = z.infer<typeof Status>;

// What one search returns, and what a fixture stores: statuses from all instances, merged.
const SearchResult = z.object({ statuses: z.array(z.unknown()) });

/** Mastodon post HTML to plain text: paragraphs and line breaks become newlines. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (entity, code: string) => {
      const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
      if (code.toLowerCase() in named) return named[code.toLowerCase()];
      const n = code.startsWith("#x") || code.startsWith("#X") ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isNaN(n) ? entity : String.fromCodePoint(n);
    })
    .trim();
}

/** Did this author opt out of being indexed or found by search? Then we skip them (D32). */
export function optedOut(account: MastodonStatus["account"]): boolean {
  return account.noindex === true || account.indexable === false;
}

export function normalizeMastodonStatus(status: MastodonStatus, instance: string): NormalizedPost {
  const { account } = status;
  const text = htmlToText(status.content);
  return {
    platform: "mastodon",
    externalId: status.uri,
    url: status.url ?? status.uri,
    // A content warning often says what the post is about ("grief", "health"), so keep it.
    text: status.spoiler_text ? `CW: ${status.spoiler_text}\n${text}` : text,
    postedAt: new Date(status.created_at),
    author: {
      externalId: account.url,
      handle: account.acct.includes("@") ? account.acct : `${account.acct}@${instance}`,
      displayName: account.display_name || undefined,
      profileUrl: account.url,
      isBot: account.bot || undefined,
    },
    lang: status.language ?? undefined,
  };
}

/**
 * Parse a search result (live or recorded). Skips statuses in the wrong shape, without a
 * usable date, older than `oldest`, or by authors who opted out. Removes repeats by uri.
 */
export function parseMastodonResult(json: unknown, instance: string, oldest = 0): NormalizedPost[] {
  const byUri = new Map<string, NormalizedPost>();
  for (const item of SearchResult.parse(json).statuses) {
    const status = Status.safeParse(item);
    if (!status.success || optedOut(status.data.account)) continue;
    const post = normalizeMastodonStatus(status.data, instance);
    const time = post.postedAt.getTime();
    if (!Number.isNaN(time) && time >= oldest && !byUri.has(post.externalId)) byUri.set(post.externalId, post);
  }
  return [...byUri.values()];
}

export function instancesFromEnv(value = process.env.MASTODON_INSTANCES): string[] {
  const list = (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.length > 0 ? list : config.defaultInstances;
}

interface MastodonAdapterOptions {
  fetchFn?: typeof fetch; // swapped in tests
  instances?: string[];
  now?: () => Date;
}

export function createMastodonAdapter(options: MastodonAdapterOptions = {}): SourceAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const instances = options.instances ?? instancesFromEnv();
  const now = options.now ?? (() => new Date());

  async function readTag(instance: string, tag: string): Promise<{ instance: string; statuses: unknown[] }> {
    const url = `https://${instance}/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=${config.pageSize}`;
    const res = await fetchFn(url, { signal: AbortSignal.timeout(sourcesConfig.requestTimeoutMs) });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      const message =
        res.status === 429 ? `Mastodon (${instance}) was rate limited.` : `Mastodon (${instance}) failed (HTTP ${res.status}).`;
      throw new SourceError("mastodon", message, res.status, body);
    }
    const json = await res.json();
    return { instance, statuses: Array.isArray(json) ? json : [] };
  }

  return {
    platform: "mastodon",
    // Recorded data: no age filter, or a fixture would be empty a month after recording.
    parseRecorded: (response) => parseMastodonResult(response, "mastodon.example"),
    async search(query: string, opts: SearchOptions): Promise<NormalizedPost[]> {
      const tags = hashtagsForQuery(query, config.hashtagsPerQuery);
      const reads = await Promise.allSettled(instances.flatMap((i) => tags.map((t) => readTag(i, t))));

      const ok = reads.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      // One failing instance or tag must not hide the others. Only fail if nothing worked.
      if (ok.length === 0 && reads.length > 0) throw (reads[0] as PromiseRejectedResult).reason;

      const oldest = Math.max(daysBefore(now(), config.maxPostAgeDays).getTime(), opts.since?.getTime() ?? 0);
      const byUri = new Map<string, NormalizedPost>();
      for (const { instance, statuses } of ok) {
        for (const post of parseMastodonResult({ statuses }, instance, oldest)) {
          if (!byUri.has(post.externalId)) byUri.set(post.externalId, post);
        }
      }
      // Newest first across instances and tags, then cut at the limit.
      return [...byUri.values()].sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime()).slice(0, opts.limit);
    },
  };
}
