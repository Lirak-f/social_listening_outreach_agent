// ingest(): the one pipeline that both the daily collector and the "Fetch fresh" button call.
// See docs/ARCHITECTURE.md section 2.
//
// Runs every step: fetch, dedupe, pre-filter, extract signals, aggregate per person, store.
// Only posts with a signal about the author are stored (D12). See ./persist.ts.

import { llmConfig } from "@/config/llm";
import type { SignalTypeId } from "@/config/signals";
import { sourcesConfig } from "@/config/sources";
import { findBlockedAuthorKeys, findSeenKeys, savePersistPlan, type SaveResult } from "@/lib/db/queries";
import { getAdapter, isSourceAvailable } from "@/lib/sources";
import { findFixture, type Fixture } from "@/lib/sources/fixtures";
import { SourceError, postKey, type NormalizedPost, type Platform, type SourceAdapter } from "@/lib/sources/types";
import { aggregatePeople, type PersonSummary } from "./aggregate";
import { expandQueries } from "./expand";
import { extractSignals, type ExtractionResult } from "./extract";
import { planPersist, type PersistPlan } from "./persist";
import { prefilter, type DropReason } from "./prefilter";

export { cleanQueries } from "./expand";

export interface IngestOptions {
  limit?: number; // posts per source per query
  since?: Date;
  phraseBankTypes?: SignalTypeId[]; // also search these event types' phrase bank (the collector)
  maxQueries?: number; // default sourcesConfig.maxQueriesPerRun
  maxPostsToAnalyze?: number; // default llmConfig.maxPostsPerRun; the collector splits it per source
}

export interface SourceFailure {
  platform: Platform;
  query?: string;
  message: string;
  rateLimited: boolean;
  usedRecordedData: boolean; // recorded posts were used instead of live ones (D14)
}

export interface IngestResult {
  queries: string[];
  sources: Platform[];
  fetched: number; // posts the sources returned in total
  recordedPosts: number; // of those, recorded data rather than live (shown with a badge, D14)
  duplicates: number; // the same post returned by more than one query
  alreadySeen: number; // handled by an earlier run
  newPosts: number; // posts left after dedupe
  doNotContact: number; // of those, posts by authors marked "do not contact": skipped, no LLM call
  prefilterDropped: Partial<Record<DropReason, number>>;
  analyzed: number; // posts the LLM answered for
  notAnalyzed: number; // over the per-run cap (llmConfig.maxPostsPerRun or maxPostsToAnalyze), left for a later run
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
  findBlockedAuthorKeys: (posts: NormalizedPost[]) => Promise<Set<string>>; // "platform:authorId"
  extractSignals: (posts: NormalizedPost[]) => Promise<ExtractionResult>;
  savePersistPlan: (plan: PersistPlan, now: Date) => Promise<SaveResult>;
  findFixture: (platform: Platform, query: string) => Fixture | undefined;
  useFixtures: () => boolean; // USE_FIXTURES=true: never call the live APIs
  now: () => Date;
}

const defaultDeps: IngestDeps = {
  getAdapter,
  isSourceAvailable,
  findSeenKeys,
  findBlockedAuthorKeys,
  extractSignals: (posts) => extractSignals(posts),
  savePersistPlan,
  findFixture: (platform, query) => findFixture(platform, query),
  useFixtures: () => process.env.USE_FIXTURES === "true",
  now: () => new Date(),
};

export async function ingest(
  rawQueries: string[],
  sources: Platform[] = sourcesConfig.defaultSources,
  options: IngestOptions = {},
  deps: IngestDeps = defaultDeps,
): Promise<IngestResult> {
  // Step 1: keywords (+ phrase bank) to search queries, phrases in quotes (D18).
  const queries = expandQueries(rawQueries, { phraseBankTypes: options.phraseBankTypes, maxQueries: options.maxQueries });
  const limit = options.limit ?? sourcesConfig.perQueryLimit;
  const errors: SourceFailure[] = [];
  const fetched: NormalizedPost[] = [];

  // Step 2: fetch. One source and one query at a time, to stay well inside rate limits.
  for (const platform of new Set(sources)) {
    if (!deps.isSourceAvailable(platform)) {
      errors.push({ platform, message: "This source is not available yet.", rateLimited: false, usedRecordedData: false });
      continue;
    }
    const adapter = deps.getAdapter(platform);
    for (const query of queries) {
      if (deps.useFixtures()) {
        const recorded = loadRecorded(adapter, query, limit, deps);
        if (recorded) fetched.push(...recorded);
        else {
          const message = "No recorded data for this keyword (USE_FIXTURES is on).";
          errors.push({ platform, query, message, rateLimited: false, usedRecordedData: false });
        }
        continue;
      }
      try {
        fetched.push(...(await adapter.search(query, { limit, since: options.since })));
      } catch (error) {
        // One failing source or query must not stop the rest. Use recorded data if we have
        // some for this query, and say so (D14). The full error goes to the server log only.
        console.error(`ingest: ${platform} failed for "${query}"`, error);
        const recorded = loadRecorded(adapter, query, limit, deps);
        if (recorded) fetched.push(...recorded);
        errors.push({
          platform,
          query,
          message: error instanceof Error ? error.message : String(error),
          rateLimited: error instanceof SourceError && error.rateLimited,
          usedRecordedData: Boolean(recorded),
        });
      }
    }
  }

  // Step 3: dedupe, first within this run, then against earlier runs.
  const unique = dedupeBatch(fetched);
  const seen = await deps.findSeenKeys(unique);
  const fresh = unique.filter((post) => !seen.has(postKey(post)));

  // Authors a reviewer marked "do not contact" are never analyzed or stored again.
  const blocked = await deps.findBlockedAuthorKeys(fresh);
  const isBlocked = (post: NormalizedPost) => blocked.has(`${post.platform}:${post.author.externalId}`);
  const blockedPosts = fresh.filter(isBlocked);

  // Step 4: pre-filter. Cheap rules, no LLM.
  const { kept, dropped } = prefilter(fresh.filter((post) => !isBlocked(post)));
  const prefilterDropped: IngestResult["prefilterDropped"] = {};
  for (const { reason } of dropped) prefilterDropped[reason] = (prefilterDropped[reason] ?? 0) + 1;

  // Step 5: signal extraction, capped so one run stays inside the LLM's free tier and
  // Vercel's time limit.
  const toAnalyze = kept.slice(0, Math.min(options.maxPostsToAnalyze ?? Infinity, llmConfig.maxPostsPerRun));
  const extraction = await deps.extractSignals(toAnalyze);

  // Step 7 before 6: group signals per person and score them, so we know what to store.
  const now = deps.now();
  const people = aggregatePeople(extraction.analyzed, now);

  // Step 6: store posts with signals, and a `processed` row for every other handled post.
  const handledWithoutSignal = [
    ...blockedPosts,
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
    recordedPosts: fetched.filter((p) => p.fromFixture).length,
    duplicates: fetched.length - unique.length,
    alreadySeen: unique.length - fresh.length,
    newPosts: fresh.length,
    doNotContact: blockedPosts.length,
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

/** Recorded posts for this query, flagged as such, or undefined if there is no usable recording. */
function loadRecorded(adapter: SourceAdapter, query: string, limit: number, deps: IngestDeps) {
  try {
    const fixture = deps.findFixture(adapter.platform, query);
    if (!fixture) return undefined;
    return adapter
      .parseRecorded(fixture.response)
      .slice(0, limit)
      .map((post) => ({ ...post, fromFixture: true }));
  } catch (error) {
    console.error(`ingest: recorded data for "${query}" could not be read`, error);
    return undefined;
  }
}


/** Keep the first copy of each post. Two queries often return the same post. */
export function dedupeBatch(posts: NormalizedPost[]): NormalizedPost[] {
  const byKey = new Map<string, NormalizedPost>();
  for (const post of posts) {
    if (!byKey.has(postKey(post))) byKey.set(postKey(post), post);
  }
  return [...byKey.values()];
}
