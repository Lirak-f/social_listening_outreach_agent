// The daily collector: runs ingest() on the taxonomy's phrase bank, a few event types a day.
// Called once a day by Vercel Cron through /api/cron/collect. Settings: src/config/collector.ts.
//
// Which event types run is worked out from the date alone, so nothing needs to be stored:
// day N searches types [N*k, N*k+1, ... N*k+k-1] (mod the number of types), k = typesPerDay.

import { collectorConfig } from "@/config/collector";
import { getSignalType, leadSignalTypes, type SignalTypeId } from "@/config/signals";
import type { Platform } from "@/lib/sources/types";
import { errorMessage } from "@/lib/utils/errors";
import { DAY_MS } from "@/lib/utils/time";
import { cleanQueries, toSearchQuery } from "./expand";
import { ingest, type IngestResult } from "./ingest";

/** The event types the collector searches on this (UTC) day. */
export function typesForDay(now: Date, perDay = collectorConfig.typesPerDay): SignalTypeId[] {
  const types = leadSignalTypes().map((t) => t.id as SignalTypeId);
  const day = Math.floor(now.getTime() / DAY_MS);
  const start = (day * perDay) % types.length;
  return Array.from({ length: Math.min(perDay, types.length) }, (_, i) => types[(start + i) % types.length]);
}

/** Take one item from each list in turn, so a cap does not cut the last list off entirely. */
function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const list of lists) if (i < list.length) out.push(list[i]);
  }
  return out;
}

/** Search queries for these event types: quoted phrases, or "#hashtag" for Mastodon. */
export function collectorQueries(types: SignalTypeId[], kind: "phrases" | "hashtags", max: number): string[] {
  const perType = types.map((id) => {
    const type = getSignalType(id);
    if (!type) return [];
    return kind === "phrases" ? type.phrases.map(toSearchQuery) : type.hashtags.map((tag) => `#${tag}`);
  });
  return cleanQueries(interleave(perType), max);
}

/** What one source's run did. Counts only: no post text or author names, as it goes to the logs. */
export interface CollectRun {
  platform: Platform;
  queries: number;
  fetched: number;
  newPosts: number;
  analyzed: number;
  notAnalyzed: number;
  llmFailed: number;
  leads: number;
  storedPosts: number;
  recordedPosts: number; // recorded data used because the live source failed (D14)
  errors: string[];
}

export interface CollectSummary {
  types: SignalTypeId[];
  runs: CollectRun[];
}

type IngestFn = typeof ingest;

export async function runCollector(now = new Date(), ingestFn: IngestFn = ingest): Promise<CollectSummary> {
  const types = typesForDay(now);
  const runs: CollectRun[] = [];

  // One source at a time: each run stays inside its share of the LLM budget and time limit.
  for (const source of collectorConfig.sources) {
    const queries = collectorQueries(types, source.queries, source.maxQueries);
    if (queries.length === 0) continue; // e.g. a type with no hashtags, for Mastodon
    const run: CollectRun = {
      platform: source.platform,
      queries: queries.length,
      fetched: 0,
      newPosts: 0,
      analyzed: 0,
      notAnalyzed: 0,
      llmFailed: 0,
      leads: 0,
      storedPosts: 0,
      recordedPosts: 0,
      errors: [],
    };
    try {
      const result = await ingestFn(queries, [source.platform], {
        limit: collectorConfig.perQueryLimit,
        maxQueries: source.maxQueries,
        maxPostsToAnalyze: source.postsToAnalyze,
      });
      Object.assign(run, summarize(result));
    } catch (error) {
      // One failing source must not stop the other.
      run.errors.push(errorMessage(error));
    }
    runs.push(run);
  }
  return { types, runs };
}

function summarize(result: IngestResult): Partial<CollectRun> {
  return {
    fetched: result.fetched,
    newPosts: result.newPosts,
    analyzed: result.analyzed,
    notAnalyzed: result.notAnalyzed,
    llmFailed: result.llmFailed,
    leads: result.people.filter((p) => p.isLead).length,
    storedPosts: result.stored?.posts ?? 0,
    recordedPosts: result.recordedPosts,
    errors: [
      ...result.errors.map((e) => `${e.platform} ${e.query ?? ""}: ${e.message}${e.usedRecordedData ? " (recorded data used)" : ""}`),
      ...(result.storeError ? [result.storeError] : []),
    ],
  };
}
