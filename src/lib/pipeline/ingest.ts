// ingest(): the one pipeline that both the daily collector and the "Fetch fresh" button call.
// See docs/ARCHITECTURE.md section 2.
//
// Phase 1 runs steps 2 and 3 only: fetch from each source, then dedupe.
// It stores nothing yet. A post may only be stored once we know it has a signal, and only
// then may its id go into `processed`. Both come with signal extraction in Phase 2.

import { sourcesConfig } from "@/config/sources";
import { findSeenKeys } from "@/lib/db/queries";
import { getAdapter, isSourceAvailable } from "@/lib/sources";
import { SourceError, postKey, type NormalizedPost, type Platform, type SourceAdapter } from "@/lib/sources/types";

export interface IngestOptions {
  limit?: number; // posts per source per query
  since?: Date;
}

export interface SourceFailure {
  platform: Platform;
  query?: string;
  message: string;
  rateLimited: boolean;
}

export interface IngestResult {
  queries: string[];
  sources: Platform[];
  fetched: number; // posts the sources returned in total
  duplicates: number; // the same post returned by more than one query
  alreadySeen: number; // handled by an earlier run
  posts: NormalizedPost[]; // new posts, ready for pre-filter and extraction
  errors: SourceFailure[];
}

// What ingest() needs from the outside world. Tests pass fakes instead of a real API and database.
export interface IngestDeps {
  getAdapter: (platform: Platform) => SourceAdapter;
  isSourceAvailable: (platform: Platform) => boolean;
  findSeenKeys: (posts: NormalizedPost[]) => Promise<Set<string>>;
}

const defaultDeps: IngestDeps = { getAdapter, isSourceAvailable, findSeenKeys };

export async function ingest(
  rawQueries: string[],
  sources: Platform[] = sourcesConfig.defaultSources,
  options: IngestOptions = {},
  deps: IngestDeps = defaultDeps,
): Promise<IngestResult> {
  const queries = cleanQueries(rawQueries);
  const limit = options.limit ?? sourcesConfig.perQueryLimit;
  const errors: SourceFailure[] = [];
  const fetched: NormalizedPost[] = [];

  // Step 2: fetch. One source and one query at a time, to stay well inside rate limits.
  for (const platform of new Set(sources)) {
    if (!deps.isSourceAvailable(platform)) {
      errors.push({ platform, message: "This source is not available yet.", rateLimited: false });
      continue;
    }
    const adapter = deps.getAdapter(platform);
    for (const query of queries) {
      try {
        fetched.push(...(await adapter.search(query, { limit, since: options.since })));
      } catch (error) {
        // One failing source or query must not stop the rest.
        // Phase 2: fall back to recorded fixtures here and flag them.
        // The full error (with the raw API response) goes to the server log only.
        console.error(`ingest: ${platform} failed for "${query}"`, error);
        errors.push({
          platform,
          query,
          message: error instanceof Error ? error.message : String(error),
          rateLimited: error instanceof SourceError && error.rateLimited,
        });
      }
    }
  }

  // Step 3: dedupe, first within this run, then against earlier runs.
  const unique = dedupeBatch(fetched);
  const seen = await deps.findSeenKeys(unique);
  const fresh = unique.filter((post) => !seen.has(postKey(post)));

  // Steps 4 to 7 (pre-filter, extract, persist, aggregate) arrive in Phase 2.

  return {
    queries,
    sources: [...new Set(sources)],
    fetched: fetched.length,
    duplicates: fetched.length - unique.length,
    alreadySeen: unique.length - fresh.length,
    posts: fresh,
    errors,
  };
}

/** Trim, drop empty and repeated keywords (ignoring case), and cap how many run at once. */
export function cleanQueries(rawQueries: string[]): string[] {
  const byLowercase = new Map<string, string>();
  for (const raw of rawQueries) {
    const query = raw.trim().replace(/\s+/g, " ");
    if (query && !byLowercase.has(query.toLowerCase())) byLowercase.set(query.toLowerCase(), query);
  }
  return [...byLowercase.values()].slice(0, sourcesConfig.maxQueriesPerRun);
}

/** Keep the first copy of each post. Two queries often return the same post. */
export function dedupeBatch(posts: NormalizedPost[]): NormalizedPost[] {
  const byKey = new Map<string, NormalizedPost>();
  for (const post of posts) {
    if (!byKey.has(postKey(post))) byKey.set(postKey(post), post);
  }
  return [...byKey.values()];
}
