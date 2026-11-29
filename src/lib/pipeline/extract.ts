// Step 5 of ingest(): ask the LLM which posts carry a life-event signal (ARCHITECTURE.md section 5).
//
// Posts go to the LLM in small batches. Each reply is checked with zod, then every signal is
// checked in code: its type must be in the taxonomy, its evidence must really appear in the
// post (D13), the event must not be someone else's (D3) or from years ago. Health posts are dropped whole (D4).

import { z } from "zod";
import { llmConfig } from "@/config/llm";
import { extractMessages } from "@/config/prompts/extract";
import { scoringConfig, type Subject, type Tier } from "@/config/scoring";
import { getSignalType, type SignalTypeId } from "@/config/signals";
import { completeJson } from "@/lib/llm/client";
import type { NormalizedPost } from "@/lib/sources/types";
import { errorMessage } from "@/lib/utils/errors";

const SignalReply = z.object({
  type: z.string(), // checked against the taxonomy below, so one unknown type cannot fail the batch
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  subject: z.enum(["self", "other", "unclear"]),
  timing: z.enum(["long_ago", "past", "current", "upcoming"]),
  evidence: z.string(),
  confidence: z.number().min(0).max(1),
});

const PostReply = z.object({
  postId: z.string(),
  language: z.enum(["en", "other"]),
  exclude: z.enum(["none", "brand_or_ad", "news", "joke_or_fiction", "health", "likely_minor", "other"]),
  signals: z.array(SignalReply),
});

export const ExtractionReply = z.object({ posts: z.array(PostReply) });
type SignalReply = z.infer<typeof SignalReply>;

export interface ExtractedSignal {
  type: SignalTypeId;
  tier: Tier;
  subject: Exclude<Subject, "other">; // "other" signals are dropped here
  timing: "past" | "current" | "upcoming"; // "long_ago" signals are dropped here
  evidence: string; // copied from the post itself, not from the LLM's reply
  confidence: number;
  sensitive: boolean; // from the taxonomy
}

export interface AnalyzedPost {
  post: NormalizedPost;
  language: "en" | "other";
  signals: ExtractedSignal[]; // empty if the post has no usable signal
}

// Why checkSignal() dropped a signal. Counted per run, for logs and the eval.
export const SIGNAL_DROP_REASONS = [
  "unknown_type",
  "excluded_type",
  "excluded_post",
  "not_english",
  "not_self",
  "long_ago",
  "low_confidence",
  "evidence_not_found",
] as const;
export type SignalDropReason = (typeof SIGNAL_DROP_REASONS)[number];

export interface ExtractionResult {
  analyzed: AnalyzedPost[];
  // Posts whose batch failed or that the LLM skipped. They are not marked as processed,
  // so the next run tries them again.
  failed: NormalizedPost[];
  droppedSignals: Record<SignalDropReason, number>; // for logs and the eval
}

export type CompleteJson = typeof completeJson;

export async function extractSignals(
  posts: NormalizedPost[],
  complete: CompleteJson = completeJson,
): Promise<ExtractionResult> {
  const result: ExtractionResult = {
    analyzed: [],
    failed: [],
    // Every reason starts at 0, so the counts always list all of them.
    droppedSignals: Object.fromEntries(SIGNAL_DROP_REASONS.map((reason) => [reason, 0])) as Record<SignalDropReason, number>,
  };

  // One batch at a time, to stay inside the free tier's tokens per minute.
  for (let start = 0; start < posts.length; start += llmConfig.extractBatchSize) {
    const batch = posts.slice(start, start + llmConfig.extractBatchSize);
    // Short ids ("p1", "p2") instead of long platform ids: fewer tokens, nothing to mistype.
    const byShortId = new Map(batch.map((post, i) => [`p${i + 1}`, post]));

    let replies: z.infer<typeof PostReply>[];
    try {
      const messages = extractMessages([...byShortId].map(([id, post]) => ({ id, text: post.text })));
      replies = (await complete(messages, ExtractionReply)).data.posts;
    } catch (error) {
      console.error(`extract: batch of ${batch.length} posts failed`, errorMessage(error));
      result.failed.push(...batch);
      continue;
    }

    const answered = new Set<string>();
    for (const reply of replies) {
      const post = byShortId.get(reply.postId);
      if (!post || answered.has(reply.postId)) continue; // an id we never sent, or a repeat
      answered.add(reply.postId);

      const signals: ExtractedSignal[] = [];
      for (const signal of reply.signals) {
        const checked = checkSignal(signal, post.text, reply.exclude, reply.language);
        if (typeof checked === "string") result.droppedSignals[checked]++;
        else signals.push(checked);
      }
      result.analyzed.push({ post, language: reply.language, signals });
    }
    for (const [id, post] of byShortId) if (!answered.has(id)) result.failed.push(post);
  }
  return result;
}

/** Turn one LLM signal into an ExtractedSignal, or say why it is dropped. */
export function checkSignal(
  signal: SignalReply,
  postText: string,
  exclude: z.infer<typeof PostReply>["exclude"],
  language: z.infer<typeof PostReply>["language"] = "en",
): ExtractedSignal | SignalDropReason {
  const type = getSignalType(signal.type);
  if (!type) return "unknown_type";
  if (type.excluded) return "excluded_type";
  if (exclude !== "none") return "excluded_post";
  // English only for now (D26): drafts and tone rules are written for English.
  if (language !== "en") return "not_english";
  if (signal.subject === "other") return "not_self";
  // A life moment from years ago says nothing about a need today.
  if (signal.timing === "long_ago") return "long_ago";
  if (signal.confidence < scoringConfig.minConfidence) return "low_confidence";

  const evidence = findEvidence(postText, signal.evidence);
  if (!evidence) return "evidence_not_found";

  return {
    type: type.id as SignalTypeId,
    tier: signal.tier,
    subject: signal.subject,
    timing: signal.timing as ExtractedSignal["timing"], // "long_ago" was dropped above
    evidence,
    confidence: signal.confidence,
    sensitive: type.sensitive,
  };
}

/**
 * Find the LLM's quote in the post and return the post's own words for it, or undefined
 * if the quote is not in the post (D13: a guard against invented evidence).
 * Case and curly vs straight quotes are ignored, because models often change them.
 */
export function findEvidence(postText: string, quote: string): string | undefined {
  const wanted = quote.trim();
  if (!wanted) return undefined;

  const exact = postText.indexOf(wanted);
  if (exact !== -1) return wanted;

  const loosePost = loosen(postText);
  const looseQuote = loosen(wanted);
  // loosen() must keep the length, so a position in loosePost is the same position in postText.
  // Lowercasing changes the length of a few rare characters; then only the exact match counts.
  if (loosePost.length !== postText.length || looseQuote.length !== wanted.length) return undefined;
  const at = loosePost.indexOf(looseQuote);
  return at === -1 ? undefined : postText.slice(at, at + wanted.length);
}

function loosen(text: string): string {
  return text.toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/[“”„]/g, '"');
}
