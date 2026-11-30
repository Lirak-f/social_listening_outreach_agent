import { describe, expect, it } from "vitest";
import { draftSystemPrompt } from "@/config/prompts/draft";
import { toneConfig } from "@/config/tone";
import { buildLeads, type LeadRow } from "@/lib/leads";
import type { LlmMessage } from "@/lib/llm/client";
import { checkDraft, editedTextProblem, namesCompany, signOff } from "@/lib/draft-rules";
import { generateDraft, type DraftDeps } from "@/lib/pipeline/draft";

const NOW = new Date();

function lead(signals: Partial<LeadRow["signal"]>[] = [{}], platform: LeadRow["person"]["platform"] = "bluesky") {
  const rows: LeadRow[] = signals.map((signal, i) => ({
    person: { id: "a", platform, handle: "a", displayName: null, profileUrl: null, status: "new", doNotContact: false, hasDraft: false },
    post: { id: `p${i}`, url: "https://example.test", text: "We finally got the keys to our first home!", postedAt: NOW, fetchedAt: NOW, fromFixture: false },
    signal: {
      id: `s${i}`,
      type: "home_purchase",
      tier: 2,
      subject: "self",
      timing: "past",
      evidence: "got the keys",
      confidence: 0.9,
      sensitive: false,
      ...signal,
    },
  }));
  return buildLeads(rows, NOW)[0];
}

// A fake LLM that answers with the given texts in turn and records what it was sent.
function fakeLlm(...texts: string[]) {
  const calls: LlmMessage[][] = [];
  const deps: DraftDeps = {
    complete: async (messages) => {
      calls.push(messages);
      return { data: { text: texts[calls.length - 1] } };
    },
    configuredSignOff: undefined,
  };
  return { deps, calls };
}

describe("signOff", () => {
  it("names the company, so the sender's employer is never hidden", () => {
    expect(signOff("Arta", undefined)).toBe("Arta from Amanet");
    expect(signOff("Arta", "Arta at Amanet")).toBe("Arta at Amanet");
    expect(signOff("Arta", "The team")).toBe("The team from Amanet");
    expect(signOff("Arta", "  ")).toBe("Arta from Amanet");
  });
});

describe("checkDraft", () => {
  it("passes a plain warm reply", () => {
    expect(checkDraft("Congratulations on the new place! Enjoy the first night in.", 300)).toEqual([]);
  });

  it("catches length, links, hashtags and product words", () => {
    expect(checkDraft("x".repeat(301), 300)[0]).toMatch(/301 characters/);
    expect(checkDraft("See https://example.com", 300)).toContain("it contains a link");
    expect(checkDraft("Visit amanet.com", 300)).toContain("it contains a link");
    expect(checkDraft("So happy for you #newhome", 300)).toContain("it contains a hashtag");
    expect(checkDraft("Have you thought about life insurance?", 300)).toEqual(['it mentions "insurance"']);
    expect(checkDraft("Get a QUOTE today", 300)).toEqual(['it mentions "quote"']);
  });

  it("matches whole words only", () => {
    expect(checkDraft("A quotable moment, truly", 300)).toEqual([]);
  });
});

describe("namesCompany", () => {
  it("accepts an edit that keeps the sign-off and rejects one that drops it", () => {
    expect(namesCompany("Congrats!\n— Arta from amanet")).toBe(true);
    expect(namesCompany("Congrats!")).toBe(false);
  });
});

describe("editedTextProblem", () => {
  it("blocks an empty, overlong or unsigned edit before it is copied", () => {
    expect(editedTextProblem("Congrats!\n— Arta from Amanet")).toBeUndefined();
    expect(editedTextProblem("   ")).toBe("The draft is empty.");
    expect(editedTextProblem(`${"a".repeat(2001)} Amanet`)).toMatch(/under 2000/);
    expect(editedTextProblem("Congrats!")).toMatch(/sign-off/);
  });
});

describe("generateDraft", () => {
  it("adds the sign-off and responds to the strongest signal", async () => {
    const { deps } = fakeLlm("Congratulations on the keys!");
    const draft = await generateDraft(lead([{ confidence: 0.4 }, { id: "strong", confidence: 0.95 }]), "Arta", deps);
    expect(draft.text).toBe("Congratulations on the keys!\n— Arta from Amanet");
    expect(draft.signalId).toBe("strong");
    expect(draft.channel).toBe("reply");
  });

  it("keeps the whole draft within the platform limit, sign-off included", async () => {
    const { deps, calls } = fakeLlm("ok");
    await generateDraft(lead(), "Arta", deps);
    const budget = toneConfig.maxLength.bluesky - "\n— Arta from Amanet".length;
    expect(calls[0][0].content).toContain(`At most ${budget} characters`);
  });

  it("asks once more, naming the broken rule, then accepts a fixed draft", async () => {
    const { deps, calls } = fakeLlm("Congrats! Time to think about life insurance.", "Congrats on the new home!");
    const draft = await generateDraft(lead(), "Arta", deps);
    expect(calls).toHaveLength(2);
    expect(calls[1].at(-1)?.content).toMatch(/mentions "insurance"/);
    expect(draft.text.startsWith("Congrats on the new home!")).toBe(true);
  });

  it("gives up after two broken drafts", async () => {
    const { deps } = fakeLlm("Get a quote", "Get a quote");
    await expect(generateDraft(lead(), "Arta", deps)).rejects.toThrow(/broke the rules twice/);
  });

  it("writes a gentle draft when any signal is sensitive", async () => {
    const { deps, calls } = fakeLlm("I'm so sorry about your dad.");
    const draft = await generateDraft(lead([{}, { type: "loss_of_parent", sensitive: true, confidence: 0.3 }]), "Arta", deps);
    expect(draft.sensitive).toBe(true);
    expect(calls[0][0].content).toContain(toneConfig.sensitiveRules[0]);
  });
});

describe("draftSystemPrompt", () => {
  it("leaves out the sensitive rules for an ordinary lead", () => {
    const prompt = draftSystemPrompt({ platform: "bluesky", event: "x", timing: "past", postText: "", sensitive: false, maxLength: 200 });
    expect(prompt).not.toContain(toneConfig.sensitiveRules[0]);
    expect(prompt).toContain(toneConfig.rules[0]);
  });
});
