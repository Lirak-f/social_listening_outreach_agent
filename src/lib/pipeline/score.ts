// Scoring (ARCHITECTURE.md section 6). All weights live in src/config/scoring.ts.
//
// signalScore = tierWeight x eventWeight x confidence x recency x subjectFactor
// personScore = 1 - product(1 - signalScore)    noisy-OR: signals add up but never pass 1

import { scoringConfig as config, type Subject, type Tier } from "@/config/scoring";
import { getSignalType } from "@/config/signals";
import { daysBefore, daysBetween } from "@/lib/utils/time";

export interface ScorableSignal {
  type: string;
  tier: Tier;
  subject: Subject;
  confidence: number;
  postedAt: Date;
}

/** Every factor of a signal's score, so the UI can explain it. */
export interface ScoreBreakdown {
  tierWeight: number;
  eventWeight: number;
  confidence: number;
  recency: number;
  subjectFactor: number;
  score: number;
}

/** 1 for a post from right now, 0.5 after halfLifeDays, 0.25 after twice that. */
export function recency(postedAt: Date, now: Date): number {
  return 0.5 ** (daysBetween(postedAt, now) / config.halfLifeDays);
}

export function scoreSignal(signal: ScorableSignal, now: Date): ScoreBreakdown {
  const type = getSignalType(signal.type);
  const factors = {
    tierWeight: config.tierWeight[signal.tier],
    eventWeight: type && !type.excluded ? type.weight : 0,
    confidence: signal.confidence,
    recency: recency(signal.postedAt, now),
    subjectFactor: config.subjectFactor[signal.subject],
  };
  const score =
    factors.tierWeight * factors.eventWeight * factors.confidence * factors.recency * factors.subjectFactor;
  return { ...factors, score };
}

/** Noisy-OR over the signal scores of one person. Signals older than the window are ignored. */
export function personScore(signals: { score: number; postedAt: Date }[], now: Date): number {
  const windowStart = daysBefore(now, config.windowDays).getTime();
  let noneIsReal = 1; // the chance that none of the signals is a real need
  for (const signal of signals) {
    if (signal.postedAt.getTime() >= windowStart) noneIsReal *= 1 - signal.score;
  }
  return 1 - noneIsReal;
}

export function isLead(score: number): boolean {
  return score >= config.leadThreshold;
}
