// Plain words for the app's internal values, so the UI never shows an enum like "upcoming".

import type { LeadStage } from "@/lib/leads";
import type { Platform } from "@/lib/sources/types";

const PLATFORM_LABELS: Record<Platform, string> = {
  bluesky: "Bluesky",
  youtube: "YouTube",
  mastodon: "Mastodon",
  manual: "Manual",
};

export function platformLabel(platform: Platform): string {
  return PLATFORM_LABELS[platform];
}

const TIMING_LABELS: Record<string, string> = {
  past: "Recently",
  current: "Now",
  upcoming: "Coming up",
};

/** When the life event happens, relative to the post. */
export function timingLabel(timing: string): string {
  return TIMING_LABELS[timing] ?? timing;
}

const STAGE_LABELS: Record<LeadStage, string> = {
  new: "New",
  drafted: "Draft ready",
  contacted: "Contacted",
  do_not_contact: "Do not contact",
};

export function stageLabel(stage: LeadStage): string {
  return STAGE_LABELS[stage];
}
