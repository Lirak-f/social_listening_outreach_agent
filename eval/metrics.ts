// Pure helpers for `npm run eval` (ARCHITECTURE.md section 12), kept apart from the runner so
// unit tests can check them without calling the LLM.

import { leadSignalTypes } from "../src/config/signals";

// Lower case, straight quotes, single spaces: "We’re  Expecting" matches "we're expecting".
const loose = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

export interface KeywordVerdict {
  isLead: boolean; // the post contains at least one keyword
  score: number; // the highest event weight among the matched types, 0 if none
  types: string[]; // event types whose phrases or hashtags matched
}

/**
 * The keyword-only baseline: what plain keyword search would call a lead. A post is a lead
 * if it contains any phrase from the phrase bank or any of the taxonomy's hashtags.
 * No pre-filter, no LLM, no subject or timing check: that is the point of the comparison (D1).
 */
export function keywordBaseline(text: string): KeywordVerdict {
  const haystack = loose(text);
  const matched = leadSignalTypes().filter(
    (type) =>
      type.phrases.some((phrase) => haystack.includes(loose(phrase))) ||
      type.hashtags.some((tag) => new RegExp(`#${tag}\\b`, "i").test(text)),
  );
  return {
    isLead: matched.length > 0,
    score: Math.max(0, ...matched.map((t) => t.weight)),
    types: matched.map((t) => t.id),
  };
}

export interface Ranked {
  id: string;
  score: number;
  isLead: boolean; // what the method predicted
  expectedLead: boolean; // the label
}

/**
 * precision@k as the review queue sees it: the method's leads ranked by score (ties by id, so
 * the result does not depend on input order), the top k of them, and the share that really are
 * leads. If a method finds fewer than k leads, the share is of those it shows.
 */
export function precisionAtK(items: Ranked[], k: number): { precision: number; shown: number; hits: number } {
  const queue = items
    .filter((item) => item.isLead)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, k);
  const hits = queue.filter((item) => item.expectedLead).length;
  return { precision: queue.length === 0 ? 0 : Math.round((hits / queue.length) * 100) / 100, shown: queue.length, hits };
}
