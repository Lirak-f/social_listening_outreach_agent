// Step 8 of the pipeline: write a first reply for one lead (ARCHITECTURE.md section 7).
//
// The draft replies to the post with the lead's strongest signal. The LLM writes the text,
// then code checks the hard rules (length, no links, no hashtags, no product words). If a rule
// is broken, the LLM is shown its draft and the broken rules and asked once more.
// The sign-off is added in code, so the draft always says the sender works at Amanet (D5).
// Nothing here sends anything: the draft is stored for a person to review.

import { z } from "zod";
import { draftMessages, type DraftPromptInput } from "@/config/prompts/draft";
import { toneConfig } from "@/config/tone";
import type { Lead, LeadPost, LeadSignal } from "@/lib/leads";
import { completeJson, type LlmMessage } from "@/lib/llm/client";

export const DraftReply = z.object({ text: z.string().trim().min(1) });

export interface GeneratedDraft {
  text: string; // the LLM's reply plus the sign-off
  signalId: string; // the signal the draft responds to
  postId: string;
  channel: typeof toneConfig.channel;
  sensitive: boolean;
}

export interface DraftDeps {
  complete: (messages: LlmMessage[], schema: typeof DraftReply) => Promise<{ data: z.infer<typeof DraftReply> }>;
  configuredSignOff: string | undefined; // DRAFT_SIGNOFF
}

const defaultDeps: DraftDeps = {
  complete: (messages, schema) => completeJson(messages, schema),
  configuredSignOff: process.env.DRAFT_SIGNOFF,
};

/** DRAFT_SIGNOFF if set, else the reviewer's name. Always names the company (D5). */
export function signOff(reviewer: string, configured: string | undefined): string {
  const name = configured?.trim() || reviewer.trim();
  return name.toLowerCase().includes(toneConfig.companyName.toLowerCase())
    ? name
    : `${name} from ${toneConfig.companyName}`;
}

export function withSignOff(text: string, signoff: string): string {
  return `${text.trim()}\n— ${signoff}`;
}

/** The post and signal a draft responds to: the lead's strongest signal. */
export function draftTarget(lead: Lead): { post: LeadPost; signal: LeadSignal } | undefined {
  return lead.posts
    .flatMap((post) => post.signals.map((signal) => ({ post, signal })))
    .sort((a, b) => b.signal.breakdown.score - a.signal.breakdown.score)[0];
}

/** The hard rules a draft must pass, checked in code. Returns the broken ones, in words. */
export function checkDraft(text: string, maxLength: number): string[] {
  const problems: string[] = [];
  if (text.length > maxLength) problems.push(`it is ${text.length} characters, the limit is ${maxLength}`);
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|app)\b/i.test(text)) problems.push("it contains a link");
  if (/(^|\s)#\w/.test(text)) problems.push("it contains a hashtag");
  const banned = toneConfig.bannedWords.filter((word) => new RegExp(`\\b${word}\\b`, "i").test(text));
  if (banned.length > 0) problems.push(`it mentions ${banned.map((w) => `"${w}"`).join(", ")}`);
  return problems;
}

export class DraftError extends Error {}

export async function generateDraft(lead: Lead, reviewer: string, deps: DraftDeps = defaultDeps): Promise<GeneratedDraft> {
  const target = draftTarget(lead);
  if (!target) throw new DraftError("This person has no stored signal to respond to.");

  const signoff = signOff(reviewer, deps.configuredSignOff);
  const input: DraftPromptInput = {
    platform: lead.platform,
    event: target.signal.label,
    timing: target.signal.timing,
    postText: target.post.text,
    // Any sensitive signal makes the whole draft gentle, even if the strongest one is not.
    sensitive: lead.sensitive,
    // Room for "\n— " and the sign-off.
    maxLength: toneConfig.maxLength[lead.platform] - signoff.length - 3,
  };

  let messages = draftMessages(input);
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data } = await deps.complete(messages, DraftReply);
    problems = checkDraft(data.text, input.maxLength);
    if (problems.length === 0) {
      return {
        text: withSignOff(data.text, signoff),
        signalId: target.signal.id,
        postId: target.post.id,
        channel: toneConfig.channel,
        sensitive: input.sensitive,
      };
    }
    messages = [
      ...messages,
      { role: "assistant", content: JSON.stringify(data) },
      { role: "user", content: `That draft breaks the rules: ${problems.join("; ")}. Write it again.` },
    ];
  }
  throw new DraftError(`The AI's draft broke the rules twice (${problems.join("; ")}). Try again later.`);
}
