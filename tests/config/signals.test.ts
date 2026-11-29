import { describe, expect, it } from "vitest";
import { SIGNAL_TYPES, getSignalType, leadSignalTypes } from "@/config/signals";

// Guards against typos when someone edits the taxonomy by hand.
describe("signal taxonomy", () => {
  it("has unique ids", () => {
    const ids = SIGNAL_TYPES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps every weight between 0 and 1", () => {
    for (const type of SIGNAL_TYPES) {
      expect(type.weight, type.id).toBeGreaterThanOrEqual(0);
      expect(type.weight, type.id).toBeLessThanOrEqual(1);
    }
  });

  it("gives every lead type phrases in both languages", () => {
    for (const type of leadSignalTypes()) {
      expect(type.phrases.en.length, type.id).toBeGreaterThan(0);
      expect(type.phrases.sq.length, type.id).toBeGreaterThan(0);
    }
  });

  it("stores hashtags without the # sign", () => {
    for (const type of SIGNAL_TYPES) {
      for (const tag of type.hashtags) expect(tag, type.id).toMatch(/^[a-z0-9]+$/);
    }
  });

  it("excludes health and marks grief and divorce as sensitive", () => {
    expect(getSignalType("health")).toMatchObject({ excluded: true, weight: 0 });
    expect(leadSignalTypes().map((t) => t.id)).not.toContain("health");
    expect(getSignalType("loss_of_parent")?.sensitive).toBe(true);
    expect(getSignalType("divorce")?.sensitive).toBe(true);
  });

  it("returns undefined for an unknown id", () => {
    expect(getSignalType("lottery_win")).toBeUndefined();
  });
});
