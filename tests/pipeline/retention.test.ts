import { describe, expect, it } from "vitest";
import { retentionCutoff, runRetention } from "@/lib/pipeline/retention";

describe("retention", () => {
  it("deletes what was stored more than 30 days ago", () => {
    expect(retentionCutoff(new Date("2026-11-29T03:00:00Z")).toISOString()).toBe("2026-10-30T03:00:00.000Z");
  });

  it("passes the cutoff to the delete query", async () => {
    let seen: Date | undefined;
    const deleted = { drafts: 0, posts: 0, signals: 0, people: 0, processed: 0 };
    const result = await runRetention(new Date("2026-11-29T03:00:00Z"), async (cutoff) => {
      seen = cutoff;
      return deleted;
    });
    expect(seen?.toISOString()).toBe("2026-10-30T03:00:00.000Z");
    expect(result.deleted).toBe(deleted);
  });
});
