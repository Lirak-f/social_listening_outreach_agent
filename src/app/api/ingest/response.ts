// The JSON shape /api/ingest returns, shared by the route and the "Fetch fresh" form.

import { getSignalType } from "@/config/signals";
import type { PersonSummary } from "@/lib/pipeline/aggregate";
import type { IngestResult } from "@/lib/pipeline/ingest";
import type { ScoreBreakdown } from "@/lib/pipeline/score";
import type { Platform } from "@/lib/sources/types";

export interface SignalJson {
  type: string;
  label: string; // from the taxonomy, for the UI
  tier: number;
  subject: string;
  timing: string;
  evidence: string;
  confidence: number;
  sensitive: boolean;
  breakdown: ScoreBreakdown;
}

export interface PersonJson {
  platform: Platform;
  handle: string;
  displayName?: string;
  profileUrl?: string;
  score: number;
  isLead: boolean;
  sensitive: boolean; // at least one sensitive signal: gentle draft, no product mention
  fromFixture: boolean; // at least one post is recorded data, not live (D14)
  posts: { url: string; text: string; postedAt: string; fromFixture: boolean; signals: SignalJson[] }[];
}

export type IngestResponseJson = Omit<IngestResult, "people"> & { people: PersonJson[] };

// Only what the browser shows. No `raw` payloads, no author ids.
function toPersonJson(person: PersonSummary): PersonJson {
  const posts = person.posts.map(({ post, signals }) => ({
    url: post.url,
    text: post.text,
    postedAt: post.postedAt.toISOString(),
    fromFixture: post.fromFixture ?? false,
    signals: signals.map((s) => ({
      type: s.type,
      label: getSignalType(s.type)?.label ?? s.type,
      tier: s.tier,
      subject: s.subject,
      timing: s.timing,
      evidence: s.evidence,
      confidence: s.confidence,
      sensitive: s.sensitive,
      breakdown: s.breakdown,
    })),
  }));
  return {
    platform: person.platform,
    handle: person.author.handle,
    displayName: person.author.displayName,
    profileUrl: person.author.profileUrl,
    score: person.score,
    isLead: person.isLead,
    sensitive: posts.some((p) => p.signals.some((s) => s.sensitive)),
    fromFixture: posts.some((p) => p.fromFixture),
    posts,
  };
}

export function toIngestResponse(result: IngestResult): IngestResponseJson {
  return { ...result, people: result.people.map(toPersonJson) };
}
