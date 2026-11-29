// Step 6 of ingest(): decide what to store (ARCHITECTURE.md section 2, D12).
//
// - A post with at least one signal about the author (subject "self") is stored with its signals.
// - Every other post that was handled (analyzed with no such signal, or dropped by the pre-filter)
//   only gets a `processed` row: platform + id, no content, so we skip it next time.
// - Posts whose LLM batch failed, or that were over the per-run cap, are not stored at all,
//   so a later run tries them again.
//
// This file only builds the plan. src/lib/db/queries.ts writes it.

import type { NormalizedPost, Platform } from "@/lib/sources/types";
import type { PersonSummary, ScoredSignal } from "./aggregate";

export interface PersistPlan {
  people: {
    platform: Platform;
    externalId: string;
    handle: string;
    displayName?: string;
    profileUrl?: string;
    posts: { post: NormalizedPost; signals: ScoredSignal[] }[];
  }[];
  processed: { platform: Platform; externalId: string }[];
}

export function planPersist(people: PersonSummary[], handledWithoutSignal: NormalizedPost[]): PersistPlan {
  const plan: PersistPlan = { people: [], processed: [] };

  for (const person of people) {
    const keep: PersistPlan["people"][number]["posts"] = [];
    for (const { post, signals } of person.posts) {
      if (signals.some((s) => s.subject === "self")) keep.push({ post, signals });
      else plan.processed.push({ platform: post.platform, externalId: post.externalId }); // only "unclear"
    }
    if (keep.length === 0) continue;
    plan.people.push({
      platform: person.platform,
      externalId: person.author.externalId,
      handle: person.author.handle,
      displayName: person.author.displayName,
      profileUrl: person.author.profileUrl,
      posts: keep,
    });
  }

  for (const post of handledWithoutSignal) {
    plan.processed.push({ platform: post.platform, externalId: post.externalId });
  }
  return plan;
}
