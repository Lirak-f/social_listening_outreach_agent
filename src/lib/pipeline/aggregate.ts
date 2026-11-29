// Step 7 of ingest(): group signals by author and score each person.
// Pure functions only. Saving people to the database is done by the persist step.

import { authorKey, type Platform } from "@/lib/sources/types";
import { groupBy } from "@/lib/utils/collections";
import type { AnalyzedPost, ExtractedSignal } from "./extract";
import { isLead, personScore, scoreSignal, type ScoreBreakdown } from "./score";

export interface ScoredSignal extends ExtractedSignal {
  postedAt: Date;
  breakdown: ScoreBreakdown;
}

export interface PersonSummary {
  platform: Platform;
  author: AnalyzedPost["post"]["author"];
  posts: { post: AnalyzedPost["post"]; signals: ScoredSignal[] }[];
  score: number;
  lastSignalAt: Date;
  isLead: boolean;
}

/**
 * One post often yields two signals for the same event ("got the keys" and "our first home").
 * Counting both would let one post add up with itself, so per post we keep only the
 * strongest signal of each event type. Separate posts about the same event still add up.
 */
export function strongestPerType(signals: ScoredSignal[]): ScoredSignal[] {
  const best = new Map<string, ScoredSignal>();
  for (const signal of signals) {
    const current = best.get(signal.type);
    if (!current || signal.breakdown.score > current.breakdown.score) best.set(signal.type, signal);
  }
  return [...best.values()];
}

/** Group analyzed posts by author, score every signal and every person. Highest score first. */
export function aggregatePeople(analyzed: AnalyzedPost[], now: Date): PersonSummary[] {
  const withSignals = analyzed.filter((a) => a.signals.length > 0);
  const byAuthor = groupBy(withSignals, ({ post }) => authorKey({ platform: post.platform, externalId: post.author.externalId }));

  const people: PersonSummary[] = [];
  for (const group of byAuthor.values()) {
    const posts = group.map(({ post, signals }) => {
      const scored = signals.map((signal) => ({
        ...signal,
        postedAt: post.postedAt,
        breakdown: scoreSignal({ ...signal, postedAt: post.postedAt }, now),
      }));
      return { post, signals: strongestPerType(scored) };
    });
    const allSignals = posts.flatMap((p) => p.signals);
    const score = personScore(allSignals.map((s) => ({ score: s.breakdown.score, postedAt: s.postedAt })), now);
    people.push({
      platform: posts[0].post.platform,
      author: posts[0].post.author,
      posts,
      score,
      lastSignalAt: new Date(Math.max(...posts.map((p) => p.post.postedAt.getTime()))),
      isLead: isLead(score),
    });
  }
  return people.sort((a, b) => b.score - a.score);
}
