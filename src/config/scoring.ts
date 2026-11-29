// Scoring weights. See docs/ARCHITECTURE.md section 6.
//
// signalScore = tierWeight[tier] * eventWeight[type] * confidence * recency(postedAt) * subjectFactor[subject]
// personScore = 1 - product(1 - signalScore)   (noisy-OR over the person's signals in the window)
//
// Every number here is a starting guess. Tune them with the eval set (Phase 3).

export type Tier = 1 | 2 | 3 | 4;
export type Subject = "self" | "other" | "unclear";

export const scoringConfig = {
  // 1 direct intent, 2 event announced, 3 event implied, 4 new financial responsibility.
  tierWeight: { 1: 1.0, 2: 0.85, 3: 0.7, 4: 0.5 } satisfies Record<Tier, number>,

  // Only the author's own events are leads (D3). "unclear" counts half until a reviewer looks.
  subjectFactor: { self: 1.0, unclear: 0.5, other: 0 } satisfies Record<Subject, number>,

  // A signal loses half its weight every this many days.
  halfLifeDays: 30,

  // Only signals from posts this recent count towards a person's score.
  // Matches the 30-day retention rule, so nothing older is stored anyway.
  windowDays: 30,

  // A person with at least this score is a lead. A fresh, confident tier-2 signal for a
  // weight-0.4 event (new job) scores about 0.3, so this lets single strong signals through.
  leadThreshold: 0.3,

  // The UI shows a person's score as a word, not a number: "strong" from this score,
  // "medium" from leadThreshold, "weak" below it. A fresh, confident home purchase
  // (tier 2, weight 0.9) scores about 0.7, so one such post is a strong lead.
  strongLeadThreshold: 0.6,

  // How the UI names each tier, next to the event.
  tierLabel: { 1: "Asked directly", 2: "Announced", 3: "Implied", 4: "New responsibility" } satisfies Record<Tier, string>,

  // How many leads a search shows.
  topN: 20,

  // Below this the LLM is guessing. Such signals are dropped at extraction.
  minConfidence: 0.3,
};
