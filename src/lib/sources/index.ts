// Registry of source adapters. To add a source: write its adapter, then add it here.

import { createBlueskyAdapter } from "./bluesky";
import { createMastodonAdapter } from "./mastodon";
import { createYoutubeAdapter } from "./youtube";
import type { Platform, SourceAdapter } from "./types";

const factories: Partial<Record<Platform, () => SourceAdapter>> = {
  bluesky: () => createBlueskyAdapter(),
  youtube: () => createYoutubeAdapter(),
  mastodon: () => createMastodonAdapter(),
  // manual: Phase 3 (it is a form, not a search).
};

// One instance per platform, so an adapter's login session is reused between calls.
const instances = new Map<Platform, SourceAdapter>();

export function getAdapter(platform: Platform): SourceAdapter {
  const existing = instances.get(platform);
  if (existing) return existing;

  const factory = factories[platform];
  if (!factory) throw new Error(`No adapter for source "${platform}" yet.`);
  const adapter = factory();
  instances.set(platform, adapter);
  return adapter;
}

export function isSourceAvailable(platform: Platform): boolean {
  return platform in factories;
}
