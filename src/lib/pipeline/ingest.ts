// ingest(): the one pipeline that both the daily collector and the "Fetch fresh" button call.
// See docs/ARCHITECTURE.md section 2.
//
// Runs every step: fetch, dedupe, pre-filter, extract signals, aggregate per person, store.
// Only posts with a signal about the author are stored (D12). See ./persist.ts.

import { llmConfig } from "@/config/llm";
import { sourcesConfig } from "@/config/sources";
import { findSeenKeys, savePersistPlan, type SaveResult } from "@/lib/db/queries";
import { getAdapter, isSourceAvailable } from "@/lib/sources";
import { SourceError, postKey, type NormalizedPost, type Platform, type SourceAdapter } from "@/lib/sources/types";
import { aggregatePeople, type PersonSummary } from "./aggregate";
import { extractSignals, type ExtractionResult } from "./extract";
import { planPersist, type PersistPlan } from "./persist";
import { prefilter, type DropReason } from "./prefilter";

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
  newPosts: number; // posts left after dedupe
  prefilterDropped: Partial<Record<DropReason, number>>;
  analyzed: number; // posts the LLM answered for
  notAnalyzed: number; // over the per-run cap (llmConfig.maxPostsPerRun), left for a later run
  llmFailed: number; // their batch failed; tried again on a later run
  droppedSignals: ExtractionResult["droppedSignals"];
  people: PersonSummary[]; // everyone with at least one signal in this run, highest score first
  stored?: SaveResult; // what was written to the database
  storeError?: string; // set if writing failed: then nothing from this run was stored
  errors: SourceFailure[];
}

// What ingest() needs from the outside world. Tests pass fakes instead of a real API and database.
export interface IngestDeps {
  getAdapter: (platform: Platform) => SourceAdapter;
  isSourceAvailable: (platform: Platform) => boolean;
  findSeenKeys: (posts: NormalizedPost[]) => Promise<Set<string>>;
  extractSignals: (posts: NormalizedPost[]) => Promise<ExtractionResult>;
  savePersistPlan: (plan: PersistPlan, now: Date) => Promise<SaveResult>;
  now: () => Date;
}

const defaultDeps: IngestDeps = {
  getAdapter,
  isSourceAvailable,
  findSeenKeys,
  extractSignals: (posts) => extractSignals(posts),
  savePersistPlan,
  now: () => new Date(),
};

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

  // Step 4: pre-filter. Cheap rules, no LLM.
  const { kept, dropped } = prefilter(fresh);
  const prefilterDropped: IngestResult["prefilterDropped"] = {};
  for (const { reason } of dropped) prefilterDropped[reason] = (prefilterDropped[reason] ?? 0) + 1;

  // Step 5: signal extraction, capped so one run stays inside the LLM's free tier and
  // Vercel's time limit.
  const toAnalyze = kept.slice(0, llmConfig.maxPostsPerRun);
  const extraction = await deps.extractSignals(toAnalyze);

  // Step 7 before 6: group signals per person and score them, so we know what to store.
  const now = deps.now();
  const people = aggregatePeople(extraction.analyzed, now);

  // Step 6: store posts with signals, and a `processed` row for every other handled post.
  const handledWithoutSignal = [
    ...dropped.map((d) => d.post),
    ...extraction.analyzed.filter((a) => a.signals.length === 0).map((a) => a.post),
  ];
  let stored: SaveResult | undefined;
  let storeError: string | undefined;
  try {
    stored = await deps.savePersistPlan(planPersist(people, handledWithoutSignal), now);
  } catch (error) {
    // The run's results are still shown. Nothing counts as seen, so the next run retries.
    console.error("ingest: saving results failed", error);
    storeError = "Saving the results failed, so nothing from this run was stored.";
  }

  return {
    queries,
    sources: [...new Set(sources)],
    fetched: fetched.length,
    duplicates: fetched.length - unique.length,
    alreadySeen: unique.length - fresh.length,
    newPosts: fresh.length,
    prefilterDropped,
    analyzed: extraction.analyzed.length,
    notAnalyzed: kept.length - toAnalyze.length,
    llmFailed: extraction.failed.length,
    droppedSignals: extraction.droppedSignals,
    people,
    stored,
    storeError,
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
