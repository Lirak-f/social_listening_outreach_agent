// Step 1 of ingest(): turn the user's keywords (and, for the collector, the taxonomy's
// phrase bank) into search queries.
//
// Bluesky matches the separate words of an unquoted phrase, so `got the keys` finds posts
// with "got", "the" and "keys" anywhere. Quoted, it finds the phrase (D18). So phrases are
// sent in quotes. Single words, hashtags and queries that already use quotes or search
// operators are left exactly as the user wrote them.

import { getSignalType, leadSignalTypes, type SignalTypeId } from "@/config/signals";
import { sourcesConfig } from "@/config/sources";

// Anything that looks like the user is already writing a search query.
const OPERATOR = /["#@:]|(^|\s)-\S|\b(OR|AND)\b/;

/** One keyword as a search query: a plain phrase of several words gets quotes. */
export function toSearchQuery(keyword: string): string {
  const query = keyword.trim().replace(/\s+/g, " ");
  if (!query.includes(" ") || OPERATOR.test(query)) return query;
  return `"${query}"`;
}

/** The phrase bank of these event types (all lead types by default), each phrase quoted. */
export function phraseBankQueries(types: SignalTypeId[] = leadSignalTypes().map((t) => t.id as SignalTypeId)): string[] {
  return types.flatMap((id) => getSignalType(id)?.phrases ?? []).map(toSearchQuery);
}

/** Trim, drop empty and repeated queries (ignoring case), and cap how many run at once. */
export function cleanQueries(rawQueries: string[], max = sourcesConfig.maxQueriesPerRun): string[] {
  const byLowercase = new Map<string, string>();
  for (const raw of rawQueries) {
    const query = raw.trim().replace(/\s+/g, " ");
    if (query && !byLowercase.has(query.toLowerCase())) byLowercase.set(query.toLowerCase(), query);
  }
  return [...byLowercase.values()].slice(0, max);
}

/**
 * The queries one ingest() run searches: the user's keywords, then the phrase bank of the
 * chosen event types. Repeats are dropped and the total is capped (cleanQueries).
 */
export function expandQueries(
  keywords: string[],
  options: { phraseBankTypes?: SignalTypeId[]; maxQueries?: number } = {},
): string[] {
  const fromBank = options.phraseBankTypes ? phraseBankQueries(options.phraseBankTypes) : [];
  return cleanQueries([...keywords.map(toSearchQuery), ...fromBank], options.maxQueries);
}
