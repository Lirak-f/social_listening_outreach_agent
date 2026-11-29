import { describe, expect, it } from "vitest";
import type { PersonSummary, ScoredSignal } from "@/lib/pipeline/aggregate";
import { planPersist } from "@/lib/pipeline/persist";
import type { NormalizedPost } from "@/lib/sources/types";

function post(id: string): NormalizedPost {
  return {
    platform: "bluesky",
    externalId: id,
    url: `https://bsky.app/profile/a/post/${id}`,
    text: "Finally got the keys to our first home",
    postedAt: new Date("2026-11-28T10:00:00Z"),
    author: { externalId: "did:plc:a", handle: "a.bsky.social", displayName: "A" },
  };
}

function signal(subject: ScoredSignal["subject"]): ScoredSignal {
  return {
    type: "home_purchase",
    tier: 2,
    subject,
    timing: "past",
    evidence: "got the keys",
    confidence: 0.9,
    sensitive: false,
    postedAt: new Date("2026-11-28T10:00:00Z"),
    breakdown: { tierWeight: 0.85, eventWeight: 0.9, confidence: 0.9, recency: 1, subjectFactor: 1, score: 0.69 },
  };
}

function person(posts: PersonSummary["posts"]): PersonSummary {
  return { platform: "bluesky", author: posts[0].post.author, posts, score: 0.7, lastSignalAt: new Date(), isLead: true };
}

describe("planPersist", () => {
  it("stores posts with a signal about the author, with all their signals", () => {
    const plan = planPersist([person([{ post: post("1"), signals: [signal("self"), signal("unclear")] }])], []);
    expect(plan.people).toHaveLength(1);
    expect(plan.people[0]).toMatchObject({ externalId: "did:plc:a", handle: "a.bsky.social", displayName: "A" });
    expect(plan.people[0].posts[0].signals).toHaveLength(2);
    expect(plan.processed).toEqual([]);
  });

  it("does not store a post whose only signals are unclear, but marks it processed", () => {
    const plan = planPersist([person([{ post: post("1"), signals: [signal("unclear")] }])], []);
    expect(plan.people).toEqual([]);
    expect(plan.processed).toEqual([{ platform: "bluesky", externalId: "1" }]);
  });

  it("keeps only the stored posts of a person who has both kinds", () => {
    const plan = planPersist(
      [person([{ post: post("1"), signals: [signal("self")] }, { post: post("2"), signals: [signal("unclear")] }])],
      [],
    );
    expect(plan.people[0].posts.map((p) => p.post.externalId)).toEqual(["1"]);
    expect(plan.processed).toEqual([{ platform: "bluesky", externalId: "2" }]);
  });

  it("marks posts handled without a signal as processed, storing no content", () => {
    const plan = planPersist([], [post("3")]);
    expect(plan).toEqual({ people: [], processed: [{ platform: "bluesky", externalId: "3" }] });
  });
});
