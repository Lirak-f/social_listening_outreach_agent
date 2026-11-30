import { describe, expect, it } from "vitest";
import { scoringConfig } from "@/config/scoring";
import {
  LeadSearchParams,
  buildLeads,
  emptyReason,
  filterLeads,
  leadStage,
  leadStrength,
  sortLeads,
  strongestSignal,
  type LeadRow,
} from "@/lib/leads";

const NOW = new Date("2026-11-29T12:00:00Z");

function row(
  personId: string,
  postId: string,
  signal: Partial<LeadRow["signal"]> = {},
  postedAt = NOW,
  fetchedAt = NOW,
): LeadRow {
  return {
    person: {
      id: personId,
      platform: "bluesky",
      handle: `${personId}.bsky.social`,
      displayName: null,
      profileUrl: null,
      status: "new",
      doNotContact: false,
      hasDraft: false,
    },
    post: { id: postId, url: `https://example.test/${postId}`, text: "Finally got the keys!", postedAt, fetchedAt, fromFixture: false },
    signal: {
      id: `${postId}-${signal.type ?? "home_purchase"}`,
      type: "home_purchase",
      tier: 2,
      subject: "self",
      timing: "past",
      evidence: "got the keys",
      confidence: 0.9,
      sensitive: false,
      ...signal,
    },
  };
}

describe("buildLeads", () => {
  it("groups signals into posts and posts into people", () => {
    const leads = buildLeads(
      [row("a", "p1"), row("a", "p1", { type: "new_baby", evidence: "Finally" }), row("a", "p2"), row("b", "p3")],
      NOW,
    );
    expect(leads).toHaveLength(2);
    const a = leads.find((l) => l.id === "a")!;
    expect(a.posts).toHaveLength(2);
    expect(a.posts.find((p) => p.id === "p1")!.signals).toHaveLength(2);
    expect(a.eventTypes.sort()).toEqual(["home_purchase", "new_baby"]);
  });

  it("scores with today's recency, so an older post counts less", () => {
    const fresh = buildLeads([row("a", "p1")], NOW)[0];
    const old = buildLeads([row("a", "p1", {}, new Date(NOW.getTime() - scoringConfig.halfLifeDays * 86_400_000))], NOW)[0];
    expect(old.score).toBeCloseTo(fresh.score / 2, 5);
    // tier 2 (0.85) x home purchase (0.9) x confidence 0.9 x recency 1 x self 1
    expect(fresh.posts[0].signals[0].breakdown.score).toBeCloseTo(0.85 * 0.9 * 0.9, 5);
  });

  it("adds signals from several posts with noisy-OR and ranks the highest score first", () => {
    const [first, second] = buildLeads([row("a", "p1"), row("b", "p2"), row("b", "p3")], NOW);
    expect(first.id).toBe("b");
    const single = second.score;
    expect(first.score).toBeCloseTo(1 - (1 - single) ** 2, 5);
  });

  it("flags sensitive and recorded data, and sorts posts newest first", () => {
    const older = new Date("2026-11-20T00:00:00Z");
    const rows = [row("a", "p1", {}, older), row("a", "p2", { type: "loss_of_parent", sensitive: true })];
    rows[0].post.fromFixture = true;
    const [lead] = buildLeads(rows, NOW);
    expect(lead.sensitive).toBe(true);
    expect(lead.fromFixture).toBe(true);
    expect(lead.posts.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(lead.lastSignalAt).toEqual(NOW);
    expect(lead.posts[0].signals[0].label).toBe("Losing a parent");
  });
});

describe("filterLeads", () => {
  const leads = buildLeads(
    [row("strong", "p1"), row("weak", "p2", { confidence: 0.3, tier: 4 }), row("baby", "p3", { type: "new_baby" })],
    NOW,
  );

  it("hides people below the threshold unless asked", () => {
    expect(filterLeads(leads, {}).shown.map((l) => l.id)).not.toContain("weak");
    expect(filterLeads(leads, { includeBelowThreshold: true }).shown.map((l) => l.id)).toContain("weak");
  });

  it("filters by event type", () => {
    expect(filterLeads(leads, { type: "new_baby" }).shown.map((l) => l.id)).toEqual(["baby"]);
  });

  it("keeps the top N and reports the total", () => {
    expect(filterLeads(leads, { includeBelowThreshold: true }, 1)).toMatchObject({ total: 3 });
    expect(filterLeads(leads, { includeBelowThreshold: true }, 1).shown).toHaveLength(1);
  });
});

describe("sortLeads", () => {
  const DAY = 86_400_000;
  // "old" is the strongest (two posts), "new" posted most recently, "mid" is in between.
  const leads = buildLeads(
    [
      row("old", "p1", {}, new Date(NOW.getTime() - 2 * DAY)),
      row("old", "p2", {}, new Date(NOW.getTime() - 2 * DAY)),
      row("mid", "p3", { confidence: 0.6 }, new Date(NOW.getTime() - DAY)),
      row("new", "p4", { confidence: 0.5 }),
    ],
    NOW,
  );
  const ids = (sorted: typeof leads) => sorted.map((l) => l.id);

  it("sorts strongest first by default", () => {
    expect(ids(sortLeads(leads))).toEqual(["old", "mid", "new"]);
    expect(ids(sortLeads(leads, { column: "strength", dir: "asc" }))).toEqual(["new", "mid", "old"]);
  });

  it("sorts by last post date, both ways", () => {
    expect(ids(sortLeads(leads, { column: "date", dir: "desc" }))).toEqual(["new", "mid", "old"]);
    expect(ids(sortLeads(leads, { column: "date", dir: "asc" }))).toEqual(["old", "mid", "new"]);
  });

  it("sorts by when the lead was generated, newest run first", () => {
    // "early" posted last but was found first; "late" posted earlier but a later run found it.
    const found = buildLeads(
      [
        row("early", "p5", {}, NOW, new Date(NOW.getTime() - 2 * DAY)),
        row("late", "p6", {}, new Date(NOW.getTime() - DAY), NOW),
        row("late", "p7", {}, new Date(NOW.getTime() - 3 * DAY), new Date(NOW.getTime() - 3 * DAY)),
      ],
      NOW,
    );
    expect(found.find((l) => l.id === "late")?.generatedAt).toEqual(NOW); // the newest of its posts
    expect(ids(sortLeads(found, { column: "generated", dir: "desc" }))).toEqual(["late", "early"]);
    expect(ids(sortLeads(found, { column: "date", dir: "desc" }))).toEqual(["early", "late"]);
  });

  it("sorts before keeping the first N", () => {
    const { shown } = filterLeads(leads, { includeBelowThreshold: true, sort: { column: "date", dir: "desc" } }, 1);
    expect(ids(shown)).toEqual(["new"]);
  });

  it("reads the sort from the URL and ignores unknown values", () => {
    expect(LeadSearchParams.parse({ sort: "date", dir: "asc" })).toMatchObject({ sort: "date", dir: "asc" });
    expect(LeadSearchParams.parse({ sort: "name", dir: "up" })).toMatchObject({ sort: undefined, dir: undefined });
  });
});

describe("emptyReason", () => {
  const leads = buildLeads([row("strong", "p1"), row("weak", "p2", { confidence: 0.3, tier: 4, type: "new_baby" })], NOW);

  it("is null when something is shown", () => {
    expect(emptyReason(leads, {})).toBeNull();
  });

  it("says nothing is stored when there are no people", () => {
    expect(emptyReason([], {})).toEqual({ kind: "nothing-stored" });
  });

  it("counts the matching people hidden below the threshold", () => {
    expect(emptyReason(leads, { type: "new_baby" })).toEqual({ kind: "below-threshold", count: 1 });
  });

  it("says no match when the filters exclude everyone", () => {
    expect(emptyReason(leads, { type: "marriage" })).toEqual({ kind: "no-match" });
    expect(emptyReason(leads, { type: "marriage", includeBelowThreshold: true })).toEqual({ kind: "no-match" });
  });
});

describe("strongestSignal", () => {
  it("picks the highest-scoring signal across all posts, with its post", () => {
    const [lead] = buildLeads([row("a", "p1", { confidence: 0.5 }), row("a", "p2", { confidence: 0.95 })], NOW);
    const strongest = strongestSignal(lead)!;
    expect(strongest.post.id).toBe("p2");
    expect(strongest.signal.confidence).toBe(0.95);
  });
});

describe("leadStrength", () => {
  it("names the score with the thresholds from the scoring config", () => {
    expect(leadStrength(scoringConfig.strongLeadThreshold)).toBe("strong");
    expect(leadStrength(scoringConfig.leadThreshold)).toBe("medium");
    expect(leadStrength(scoringConfig.leadThreshold - 0.01)).toBe("weak");
  });
});

describe("leadStage", () => {
  const person = { status: "new" as const, hasDraft: false, doNotContact: false };

  it("follows the review flow: new, draft ready, contacted", () => {
    expect(leadStage(person)).toBe("new");
    expect(leadStage({ ...person, hasDraft: true })).toBe("drafted");
    expect(leadStage({ ...person, hasDraft: true, status: "reviewing" })).toBe("drafted");
    expect(leadStage({ ...person, hasDraft: true, status: "contacted" })).toBe("contacted");
  });

  it("shows do not contact over any other step", () => {
    expect(leadStage({ ...person, doNotContact: true })).toBe("do_not_contact");
    expect(leadStage({ ...person, hasDraft: true, status: "contacted", doNotContact: true })).toBe("do_not_contact");
  });
});
