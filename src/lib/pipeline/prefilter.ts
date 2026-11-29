// Step 4 of ingest(): drop obvious noise with cheap rules before spending LLM calls.
// The rules and their thresholds live in src/config/prefilter.ts.

import { prefilterConfig as config } from "@/config/prefilter";
import type { NormalizedPost } from "@/lib/sources/types";

export type DropReason =
  | "bot_account"
  | "too_short"
  | "other_language"
  | "too_many_hashtags"
  | "noise_pattern"
  | "shared_by_many";

export interface PrefilterResult {
  kept: NormalizedPost[];
  dropped: { post: NormalizedPost; reason: DropReason }[];
}

export function prefilter(posts: NormalizedPost[]): PrefilterResult {
  const result: PrefilterResult = { kept: [], dropped: [] };
  const sharedTexts = textsPostedByManyAuthors(posts);

  for (const post of posts) {
    const reason =
      dropReason(post) ?? (sharedTexts.has(normalizeText(post.text)) ? "shared_by_many" : undefined);
    if (reason) result.dropped.push({ post, reason });
    else result.kept.push(post);
  }
  return result;
}

/** Why one post should be dropped, or undefined if it should go on to the LLM. */
export function dropReason(post: NormalizedPost): DropReason | undefined {
  if (post.author.isBot) return "bot_account";

  const letters = lettersOf(stripLinksMentionsHashtags(post.text));
  if (letters.length < config.minLetters) return "too_short";

  const latin = letters.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latin / letters.length < config.minLatinShare) return "other_language";

  const hashtags = post.text.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (hashtags > config.maxHashtags) return "too_many_hashtags";

  if (config.noisePatterns.some((pattern) => pattern.test(post.text))) return "noise_pattern";

  return undefined;
}

/**
 * Texts that two or more different authors posted in this batch. The same words from
 * several accounts is a shared headline, a quote or a bot network, not a personal update.
 */
function textsPostedByManyAuthors(posts: NormalizedPost[]): Set<string> {
  const authorsByText = new Map<string, Set<string>>();
  for (const post of posts) {
    const text = normalizeText(post.text);
    if (!authorsByText.has(text)) authorsByText.set(text, new Set());
    authorsByText.get(text)!.add(post.author.externalId);
  }
  const shared = new Set<string>();
  for (const [text, authors] of authorsByText) if (authors.size > 1) shared.add(text);
  return shared;
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function stripLinksMentionsHashtags(text: string): string {
  return text
    .replace(/\b(https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\b[\w-]+(\.[\w-]+)+\/\S*/g, " ") // bare links like "youtu.be/abc"
    .replace(/[@#][\p{L}\p{N}_.-]+/gu, " ");
}

/** Only the letters of a text, in any alphabet. */
function lettersOf(text: string): string {
  return text.match(/\p{L}/gu)?.join("") ?? "";
}
