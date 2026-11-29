import { describe, expect, it } from "vitest";
import { extractMessages } from "@/config/prompts/extract";
import { checkSignal, extractSignals, findEvidence, type CompleteJson } from "@/lib/pipeline/extract";
import type { NormalizedPost } from "@/lib/sources/types";

function post(id: string, text: string): NormalizedPost {
  return {
    platform: "bluesky",
    externalId: `at://did:plc:a/app.bsky.feed.post/${id}`,
    url: `https://bsky.app/profile/a/post/${id}`,
    text,
    postedAt: new Date("2026-11-28T10:00:00Z"),
    author: { externalId: "did:plc:a", handle: "a.bsky.social" },
  };
}

const keys = post("1", "Finally got the keys to our first home today!");
const sister = post("2", "My sister had a baby girl this morning, I'm an aunt!");

const signal = (overrides: object = {}) => ({
  type: "home_purchase",
  tier: 3 as const,
  subject: "self" as const,
  timing: "past" as const,
  evidence: "got the keys",
  confidence: 0.8,
  ...overrides,
});

// A fake LLM that answers each batch with a fixed reply (or throws).
function fakeComplete(replies: (object | Error)[]): { complete: CompleteJson; prompts: string[] } {
  const prompts: string[] = [];
  const complete = (async (messages, schema) => {
    prompts.push(messages[1].content);
    const next = replies.shift();
    if (!next || next instanceof Error) throw next ?? new Error("no reply");
    return { data: schema.parse(next), provider: "groq" };
  }) as CompleteJson;
  return { complete, prompts };
}

describe("findEvidence", () => {
  it("accepts an exact quote", () => {
    expect(findEvidence(keys.text, "got the keys")).toBe("got the keys");
  });

  it("ignores case and curly quotes, and returns the post's own words", () => {
    expect(findEvidence("We’re expecting in May", "we're expecting")).toBe("We’re expecting");
  });

  it("rejects a quote that is not in the post", () => {
    expect(findEvidence(keys.text, "bought a house")).toBeUndefined();
    expect(findEvidence(keys.text, "   ")).toBeUndefined();
  });
});

describe("checkSignal", () => {
  it("keeps a valid signal and adds the sensitive flag from the taxonomy", () => {
    expect(checkSignal(signal(), keys.text, "none")).toMatchObject({ type: "home_purchase", sensitive: false });
    const grief = checkSignal(signal({ type: "loss_of_parent", evidence: "keys" }), keys.text, "none");
    expect(grief).toMatchObject({ sensitive: true });
  });

  it.each([
    ["unknown_type", signal({ type: "lottery_win" }), "none"],
    ["excluded_type", signal({ type: "health" }), "none"],
    ["excluded_post", signal(), "health"],
    ["not_self", signal({ subject: "other" }), "none"],
    ["long_ago", signal({ timing: "long_ago" }), "none"],
    ["low_confidence", signal({ confidence: 0.1 }), "none"],
    ["evidence_not_found", signal({ evidence: "signed the mortgage" }), "none"],
  ] as const)("drops it as %s", (reason, input, exclude) => {
    expect(checkSignal(input, keys.text, exclude)).toBe(reason);
  });

  it("drops signals from posts that are not in English (D26)", () => {
    expect(checkSignal(signal(), keys.text, "none", "other")).toBe("not_english");
  });
});

describe("extractSignals", () => {
  it("sends short ids and maps the reply back to the right posts", async () => {
    const { complete, prompts } = fakeComplete([
      {
        posts: [
          { postId: "p1", language: "en", exclude: "none", signals: [signal()] },
          { postId: "p2", language: "en", exclude: "none", signals: [signal({ type: "new_baby", subject: "other", evidence: "had a baby" })] },
        ],
      },
    ]);

    const result = await extractSignals([keys, sister], complete);

    expect(JSON.parse(prompts[0])).toEqual({ posts: [{ id: "p1", text: keys.text }, { id: "p2", text: sister.text }] });
    expect(result.analyzed.map((a) => [a.post.externalId, a.signals.length])).toEqual([
      [keys.externalId, 1],
      [sister.externalId, 0],
    ]);
    expect(result.droppedSignals.not_self).toBe(1);
    expect(result.failed).toEqual([]);
  });

  it("marks a failed batch and skipped posts as failed, so they are retried later", async () => {
    const many = Array.from({ length: 10 }, (_, i) => post(String(i), `post number ${i} with enough text`));
    const { complete } = fakeComplete([
      new Error("Groq rate limit reached."),
      { posts: [{ postId: "p1", language: "en", exclude: "none", signals: [] }] }, // second batch: p2 missing
    ]);

    const result = await extractSignals(many, complete);

    // Batch size is 8: the first 8 fail, then post 8 is answered and post 9 is skipped.
    expect(result.failed.map((p) => p.text)).toEqual([...many.slice(0, 8), many[9]].map((p) => p.text));
    expect(result.analyzed.map((a) => a.post.text)).toEqual([many[8].text]);
  });

  it("ignores ids it never sent and repeated answers", async () => {
    const { complete } = fakeComplete([
      {
        posts: [
          { postId: "p1", language: "en", exclude: "none", signals: [signal()] },
          { postId: "p1", language: "en", exclude: "none", signals: [signal(), signal()] },
          { postId: "p9", language: "en", exclude: "none", signals: [signal()] },
        ],
      },
    ]);
    const result = await extractSignals([keys], complete);
    expect(result.analyzed).toHaveLength(1);
    expect(result.analyzed[0].signals).toHaveLength(1);
  });
});

describe("extract prompt", () => {
  it("lists every lead event type and leaves out health", () => {
    const system = extractMessages([])[0].content;
    expect(system).toContain("new_baby");
    expect(system).toContain("direct_intent");
    expect(system).not.toContain("- health:");
  });
});
