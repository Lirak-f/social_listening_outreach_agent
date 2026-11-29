import { describe, expect, it } from "vitest";
import type { AuditRow } from "@/lib/db/queries";
import { cronSummary, describeAuditRow } from "@/lib/utils/audit";
import { formatDate, formatRelativeDate, initials, pluralize } from "@/lib/utils/format";
import { splitByQuotes } from "@/lib/utils/highlight";
import { splitKeywords } from "@/lib/utils/keywords";

const NOW = new Date("2026-11-29T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("formatDate", () => {
  it("shows the date and time in UTC", () => {
    expect(formatDate(NOW)).toBe("29 Nov 2026, 12:00 UTC");
  });
});

describe("formatRelativeDate", () => {
  it("says how long ago, then falls back to the day after two weeks", () => {
    expect(formatRelativeDate(NOW, NOW)).toBe("just now");
    expect(formatRelativeDate(hoursAgo(3), NOW)).toBe("3 hours ago");
    expect(formatRelativeDate(hoursAgo(24), NOW)).toBe("yesterday");
    expect(formatRelativeDate(hoursAgo(24 * 5), NOW)).toBe("5 days ago");
    expect(formatRelativeDate(hoursAgo(24 * 20), NOW)).toBe("9 Nov");
  });
});

describe("pluralize", () => {
  it("picks the singular for one and the plural otherwise", () => {
    expect(pluralize(1, "post")).toBe("1 post");
    expect(pluralize(0, "post")).toBe("0 posts");
    expect(pluralize(2, "person", "people")).toBe("2 people");
  });
});

describe("initials", () => {
  it("takes two words' first letters, or the first two letters of a handle", () => {
    expect(initials("Jane Doe")).toBe("JD");
    expect(initials("jane.bsky.social")).toBe("JB");
    expect(initials("@arta")).toBe("AR");
    expect(initials("")).toBe("?");
  });
});

describe("splitByQuotes", () => {
  it("marks every quote and joins neighbouring runs", () => {
    expect(splitByQuotes("Finally got the keys today!", ["got the keys", "not in the post"])).toEqual([
      { text: "Finally ", marked: false },
      { text: "got the keys", marked: true },
      { text: " today!", marked: false },
    ]);
  });

  it("merges overlapping quotes into one marked run", () => {
    expect(splitByQuotes("abcdef", ["bcd", "cde"])).toEqual([
      { text: "a", marked: false },
      { text: "bcde", marked: true },
      { text: "f", marked: false },
    ]);
  });
});

describe("splitKeywords", () => {
  it("splits on commas and newlines and keeps quotes", () => {
    expect(splitKeywords('"got the keys", #newborn\n closing day ,, ')).toEqual(['"got the keys"', "#newborn", "closing day"]);
  });
});

describe("audit formatting", () => {
  const row = (fields: Partial<AuditRow>): AuditRow => ({
    id: "1",
    at: NOW,
    actor: "Arta",
    action: "draft.approve",
    entityType: "draft",
    entityId: "d1",
    meta: null,
    ...fields,
  });

  it("summarizes a collector run per source", () => {
    expect(
      cronSummary({ runs: [{ platform: "bluesky", fetched: 50, analyzed: 32, leads: 1, recordedPosts: 0, errors: ["x", "y"] }] }),
    ).toBe("bluesky: 50 fetched, 32 analyzed, 1 lead, 2 errors");
    expect(cronSummary({ failed: true, error: "db down" })).toBe("failed: db down");
    expect(cronSummary({ deleted: { posts: 3, people: 1 } })).toBe("deleted 3 posts, 1 people");
  });

  it("links a review row to its person and shows a reject reason", () => {
    expect(describeAuditRow(row({ meta: { personId: "p1" } }))).toEqual({ personId: "p1", detail: undefined });
    expect(describeAuditRow(row({ entityType: "person", entityId: "p2", meta: { reason: "spam" } }))).toEqual({
      personId: "p2",
      detail: "reason: spam",
    });
  });
});

describe("initials with emoji and symbols", () => {
  it("skips anything that is not a letter or digit", () => {
    expect(initials("Wena 🍓")).toBe("WE");
    expect(initials("Grace • NSFW 🐉")).toBe("GN");
    expect(initials("🍓")).toBe("?");
  });
});
