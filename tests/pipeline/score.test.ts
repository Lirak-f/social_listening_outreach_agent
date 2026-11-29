import { describe, expect, it } from "vitest";
import { aggregatePeople, strongestPerType, type ScoredSignal } from "@/lib/pipeline/aggregate";
import type { AnalyzedPost, ExtractedSignal } from "@/lib/pipeline/extract";
import { isLead, personScore, recency, scoreSignal } from "@/lib/pipeline/score";

const now = new Date("2026-11-29T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

describe("recency", () => {
  it("halves every 30 days and never exceeds 1", () => {
    expect(recency(now, now)).toBe(1);
    expect(recency(daysAgo(30), now)).toBeCloseTo(0.5);
    expect(recency(daysAgo(60), now)).toBeCloseTo(0.25);
    expect(recency(new Date(now.getTime() + 60_000), now)).toBe(1); // a clock slightly ahead
  });
});

describe("scoreSignal", () => {
  const base = { type: "new_baby", tier: 2 as const, subject: "self" as const, confidence: 0.9, postedAt: now };

  it("multiplies tier, event weight, confidence, recency and subject", () => {
    const result = scoreSignal(base, now);
    expect(result).toMatchObject({ tierWeight: 0.85, eventWeight: 1, confidence: 0.9, recency: 1, subjectFactor: 1 });
    expect(result.score).toBeCloseTo(0.765);
  });

  it("counts an unclear subject half and someone else's event as zero", () => {
    expect(scoreSignal({ ...base, subject: "unclear" }, now).score).toBeCloseTo(0.3825);
    expect(scoreSignal({ ...base, subject: "other" }, now).score).toBe(0);
  });

  it("gives excluded and unknown types no weight", () => {
    expect(scoreSignal({ ...base, type: "health" }, now).score).toBe(0);
    expect(scoreSignal({ ...base, type: "lottery_win" }, now).score).toBe(0);
  });
});

describe("personScore", () => {
  it("adds signals up with noisy-OR and stays below 1", () => {
    expect(personScore([{ score: 0.5, postedAt: now }, { score: 0.5, postedAt: now }], now)).toBeCloseTo(0.75);
    expect(personScore(Array(20).fill({ score: 0.9, postedAt: now }), now)).toBeLessThanOrEqual(1);
  });

  it("ignores signals outside the 30-day window", () => {
    expect(personScore([{ score: 0.9, postedAt: daysAgo(31) }], now)).toBe(0);
  });

  it("is 0 with no signals", () => {
    expect(personScore([], now)).toBe(0);
  });
});

describe("isLead", () => {
  it("uses the threshold from config", () => {
    expect(isLead(0.3)).toBe(true);
    expect(isLead(0.29)).toBe(false);
  });
});

function signal(overrides: Partial<ExtractedSignal> = {}): ExtractedSignal {
  return {
    type: "home_purchase",
    tier: 3,
    subject: "self",
    timing: "past",
    evidence: "got the keys",
    confidence: 0.8,
    sensitive: false,
    ...overrides,
  };
}

function analyzed(author: string, id: string, signals: ExtractedSignal[], postedAt = now): AnalyzedPost {
  return {
    language: "en",
    signals,
    post: {
      platform: "bluesky",
      externalId: id,
      url: `https://bsky.app/profile/${author}/post/${id}`,
      text: "Finally got the keys to our first home",
      postedAt,
      author: { externalId: author, handle: `${author}.bsky.social` },
    },
  };
}

describe("strongestPerType", () => {
  it("keeps the best signal of each type", () => {
    const scored = (type: ExtractedSignal["type"], score: number) =>
      ({ ...signal({ type }), postedAt: now, breakdown: { score } }) as ScoredSignal;
    const kept = strongestPerType([scored("home_purchase", 0.3), scored("home_purchase", 0.5), scored("marriage", 0.2)]);
    expect(kept.map((s) => [s.type, s.breakdown.score])).toEqual([
      ["home_purchase", 0.5],
      ["marriage", 0.2],
    ]);
  });
});

describe("aggregatePeople", () => {
  it("groups by author, adds up several weak posts and ranks people by score", () => {
    const weak = signal({ tier: 4, confidence: 0.5 }); // 0.5 * 0.9 * 0.5 = 0.225 each
    const people = aggregatePeople(
      [
        analyzed("a", "1", [weak], daysAgo(2)),
        analyzed("a", "2", [weak]),
        analyzed("b", "3", [signal({ tier: 4, confidence: 0.4 })]),
        analyzed("c", "4", []), // no signal: not a person
      ],
      now,
    );

    expect(people.map((p) => p.author.externalId)).toEqual(["a", "b"]);
    const [a, b] = people;
    expect(a.posts).toHaveLength(2);
    expect(a.score).toBeGreaterThan(0.3); // two weak posts together make a lead
    expect(a.isLead).toBe(true);
    expect(b.isLead).toBe(false); // one weak post alone does not
    expect(a.lastSignalAt).toEqual(now);
  });

  it("does not let one post add up with itself", () => {
    const [person] = aggregatePeople(
      [analyzed("a", "1", [signal(), signal({ evidence: "our first home", confidence: 0.6 })])],
      now,
    );
    expect(person.posts[0].signals).toHaveLength(1);
    expect(person.score).toBeCloseTo(0.7 * 0.9 * 0.8);
  });
});
