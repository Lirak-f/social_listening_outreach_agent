import { describe, expect, it } from "vitest";
import { countBy, groupBy } from "@/lib/utils/collections";
import { errorMessage } from "@/lib/utils/errors";
import { DAY_MS, daysBefore, daysBetween } from "@/lib/utils/time";

describe("groupBy", () => {
  it("groups by key and keeps the order inside each group", () => {
    const groups = groupBy(["apple", "bean", "avocado", "beet"], (word) => word[0]);
    expect([...groups.entries()]).toEqual([
      ["a", ["apple", "avocado"]],
      ["b", ["bean", "beet"]],
    ]);
  });
});

describe("countBy", () => {
  it("counts items per key and leaves absent keys out", () => {
    expect(countBy(["too_short", "bot_account", "too_short"], (r) => r)).toEqual({ too_short: 2, bot_account: 1 });
    expect(countBy([], (r: string) => r)).toEqual({});
  });
});

describe("time helpers", () => {
  const now = new Date("2026-11-29T12:00:00Z");

  it("steps back whole days", () => {
    expect(daysBefore(now, 30).getTime()).toBe(now.getTime() - 30 * DAY_MS);
  });

  it("measures days between two dates, never negative", () => {
    expect(daysBetween(daysBefore(now, 1.5), now)).toBeCloseTo(1.5);
    expect(daysBetween(now, daysBefore(now, 3))).toBe(0);
  });
});

describe("errorMessage", () => {
  it("uses an Error's message, else the fallback, else the value as text", () => {
    expect(errorMessage(new Error("db down"))).toBe("db down");
    expect(errorMessage("boom", "Something failed.")).toBe("Something failed.");
    expect(errorMessage(42)).toBe("42");
  });
});
