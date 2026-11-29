// Tone rules for drafts (ARCHITECTURE.md section 7, D4, D5). The draft prompt is built from
// these, and src/lib/pipeline/draft.ts checks every draft against the hard limits in code.

import type { Platform } from "@/lib/sources/types";

export const toneConfig = {
  // Who the sender works for. Every draft ends with a sign-off that names it (D5: never hidden).
  companyName: "Amanet",

  // Rules for every draft, in the order the prompt lists them.
  rules: [
    "Respond to what the person actually said. Mention one specific detail from their post.",
    "Warm, plain and human. Write like a person, not a brand. No marketing words.",
    "Never mention insurance, policies, cover, quotes or any product. This is a first message, not a pitch.",
    "No links, no hashtags, no questions about their finances, no pressure, no call to action.",
    "One to three short sentences. At most one emoji, and only if it fits the moment.",
    "Do not pretend to know the person or to have gone through the same thing.",
  ],

  // Extra rules when the person has a sensitive signal (grief, divorce, difficult news).
  sensitiveRules: [
    "This is a hard moment for them. Offer condolence or support only.",
    "Be brief and gentle. No congratulations, no exclamation marks, no emoji.",
    "Do not ask them anything that needs an answer.",
  ],

  // Words a first message must not contain (checked in code, case-insensitive, whole words).
  // The sign-off is added after this check, so the company name itself is allowed there.
  bannedWords: ["insurance", "insure", "insured", "policy", "policies", "coverage", "premium", "premiums", "quote"],

  // Longest draft per platform, sign-off included. A Bluesky post is limited to 300 characters.
  maxLength: { bluesky: 300, youtube: 500, mastodon: 500, manual: 500 } satisfies Record<Platform, number>,

  // Every draft is a reply under the person's post: "Copy and open post" opens that post.
  channel: "reply" as const,
};
