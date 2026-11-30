// Turn stored rows (one per signal, joined with its post and person) into leads for the UI.
// Pure functions only. The query that loads the rows is listLeadRows() in src/lib/db/queries.ts.
//
// Scores are computed here, at read time, with today's recency, instead of trusting
// people.score (which was computed when the person was last ingested and has decayed since).
// The data is small (30 days, signals only), so this is cheap and always matches the breakdown.

import { z } from "zod";
import type { Subject, Tier } from "@/config/scoring";
import { scoringConfig } from "@/config/scoring";
import { SIGNAL_TYPE_IDS, signalLabel } from "@/config/signals";
import { isLead, personScore, scoreSignal, type ScoreBreakdown } from "@/lib/pipeline/score";
import type { people } from "@/lib/db/schema";
import { SOURCE_PLATFORMS, type Platform } from "@/lib/sources/types";

export type PersonStatus = (typeof people.$inferSelect)["status"];

export interface StoredPerson {
  id: string;
  platform: Platform;
  handle: string;
  displayName: string | null;
  profileUrl: string | null;
  status: PersonStatus;
  doNotContact: boolean;
  hasDraft: boolean; // a draft was written, copied or not
}

export interface StoredPost {
  id: string;
  url: string;
  text: string;
  postedAt: Date;
  fetchedAt: Date; // when ingest() stored it: the run that found it
  fromFixture: boolean;
}

export interface StoredSignal {
  id: string;
  type: string;
  tier: number;
  subject: Subject;
  timing: string;
  evidence: string;
  confidence: number;
  sensitive: boolean;
}

/** One stored signal with its post and person, as listLeadRows() returns it. */
export interface LeadRow {
  person: StoredPerson;
  post: StoredPost;
  signal: StoredSignal;
}

export interface LeadSignal extends Omit<StoredSignal, "tier"> {
  tier: Tier;
  label: string; // from the taxonomy
  breakdown: ScoreBreakdown;
}

export interface LeadPost extends StoredPost {
  signals: LeadSignal[];
}

export interface Lead extends StoredPerson {
  score: number;
  isLead: boolean; // score passes scoringConfig.leadThreshold
  sensitive: boolean; // any sensitive signal: gentle draft, no product mention
  fromFixture: boolean; // any post is recorded data, not live (D14)
  lastSignalAt: Date;
  generatedAt: Date; // when a search last found a post by this person
  eventTypes: string[]; // distinct signal types, strongest first
  posts: LeadPost[]; // newest first
}

/** Group rows by person, score every signal with `now`, highest person score first. */
export function buildLeads(rows: LeadRow[], now: Date): Lead[] {
  const byPerson = new Map<string, { person: StoredPerson; posts: Map<string, LeadPost> }>();
  for (const row of rows) {
    const entry = byPerson.get(row.person.id) ?? { person: row.person, posts: new Map() };
    byPerson.set(row.person.id, entry);
    const post = entry.posts.get(row.post.id) ?? { ...row.post, signals: [] };
    entry.posts.set(row.post.id, post);
    const tier = row.signal.tier as Tier;
    post.signals.push({
      ...row.signal,
      tier,
      label: signalLabel(row.signal.type),
      breakdown: scoreSignal({ ...row.signal, tier, postedAt: row.post.postedAt }, now),
    });
  }

  const leads: Lead[] = [];
  for (const { person, posts: postMap } of byPerson.values()) {
    const posts = [...postMap.values()].sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
    for (const post of posts) post.signals.sort((a, b) => b.breakdown.score - a.breakdown.score);
    const signals = posts.flatMap((p) => p.signals.map((s) => ({ ...s, postedAt: p.postedAt })));
    const score = personScore(signals.map((s) => ({ score: s.breakdown.score, postedAt: s.postedAt })), now);
    const strongestFirst = [...signals].sort((a, b) => b.breakdown.score - a.breakdown.score);
    leads.push({
      ...person,
      score,
      isLead: isLead(score),
      sensitive: signals.some((s) => s.sensitive),
      fromFixture: posts.some((p) => p.fromFixture),
      lastSignalAt: posts[0].postedAt,
      generatedAt: new Date(Math.max(...posts.map((p) => p.fetchedAt.getTime()))),
      eventTypes: [...new Set(strongestFirst.map((s) => s.type))],
      posts,
    });
  }
  return leads.sort((a, b) => b.score - a.score);
}

/** The lead's strongest signal and its post: what the list previews and the draft replies to. */
export function strongestSignal(lead: Lead): { post: LeadPost; signal: LeadSignal } | undefined {
  return lead.posts
    .flatMap((post) => post.signals.map((signal) => ({ post, signal })))
    .sort((a, b) => b.signal.breakdown.score - a.signal.breakdown.score)[0];
}

// Where a lead is in the review flow, for the Status column. Derived from what is stored, so
// it needs no column of its own. Rejected people are deleted, so they have no stage.
export type LeadStage = "new" | "drafted" | "contacted" | "do_not_contact";

/** Do not contact wins over everything; otherwise the furthest step reached. */
export function leadStage(lead: Pick<Lead, "status" | "hasDraft" | "doNotContact">): LeadStage {
  if (lead.doNotContact) return "do_not_contact";
  if (lead.status === "contacted") return "contacted";
  if (lead.hasDraft || lead.status === "reviewing") return "drafted";
  return "new";
}

export type LeadStrength = "strong" | "medium" | "weak";

/** The score as a word for the UI. Thresholds live in src/config/scoring.ts. */
export function leadStrength(score: number): LeadStrength {
  if (score >= scoringConfig.strongLeadThreshold) return "strong";
  if (isLead(score)) return "medium";
  return "weak";
}

// The lead table's sortable columns. Strongest first is the default view.
// "date" is when the person last posted; "generated" is when a search last found them, so
// sorting by it puts the latest run's leads on top.
export const LEAD_SORT_COLUMNS = ["strength", "date", "generated"] as const;
export type LeadSortColumn = (typeof LEAD_SORT_COLUMNS)[number];
export type SortDirection = "asc" | "desc";

export interface LeadSort {
  column: LeadSortColumn;
  dir: SortDirection;
}

export const DEFAULT_LEAD_SORT: LeadSort = { column: "strength", dir: "desc" };

/** A sorted copy. Ties fall back to the stronger lead, so the order never jumps between views. */
export function sortLeads(leads: Lead[], sort: LeadSort = DEFAULT_LEAD_SORT): Lead[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const value = (lead: Lead) => {
    if (sort.column === "date") return lead.lastSignalAt.getTime();
    if (sort.column === "generated") return lead.generatedAt.getTime();
    return lead.score;
  };
  return [...leads].sort((a, b) => sign * (value(a) - value(b)) || b.score - a.score);
}

// The search page's filters and sort, from the URL: ?type=new_baby&source=bluesky&all=1&sort=generated&dir=asc.
// Plain URL parameters, so a filtered view can be bookmarked and the form works without
// JavaScript. Unknown or empty values are ignored rather than shown as an error.
export const LeadSearchParams = z.object({
  type: z.enum(SIGNAL_TYPE_IDS).optional().catch(undefined),
  source: z.enum(SOURCE_PLATFORMS).optional().catch(undefined),
  all: z.literal("1").optional().catch(undefined),
  sort: z.enum(LEAD_SORT_COLUMNS).optional().catch(undefined),
  dir: z.enum(["asc", "desc"]).optional().catch(undefined),
});
export type LeadSearchFilters = z.infer<typeof LeadSearchParams>;

export interface LeadFilters {
  type?: string; // only people with a signal of this event type
  includeBelowThreshold?: boolean; // also show people under the lead threshold
  sort?: LeadSort; // strongest first when not set
}

/** Apply the search page filters, sort, then keep the first N (scoringConfig.topN by default). */
export function filterLeads(
  leads: Lead[],
  filters: LeadFilters,
  limit = scoringConfig.topN,
): { shown: Lead[]; total: number } {
  const matching = leads.filter(
    (lead) =>
      (filters.includeBelowThreshold || lead.isLead) && (!filters.type || lead.eventTypes.includes(filters.type)),
  );
  return { shown: sortLeads(matching, filters.sort).slice(0, limit), total: matching.length };
}

/**
 * Why the filtered list is empty, so the search page can say what to do next:
 * - "nothing-stored": no people at all for this source (a new database, or all expired)
 * - "below-threshold": `count` people match but score under the threshold, and are hidden
 * - "no-match": people are stored, but none match these filters
 * Returns null when the list is not empty.
 */
export function emptyReason(
  leads: Lead[],
  filters: LeadFilters,
): { kind: "nothing-stored" } | { kind: "below-threshold"; count: number } | { kind: "no-match" } | null {
  if (filterLeads(leads, filters).total > 0) return null;
  if (leads.length === 0) return { kind: "nothing-stored" };
  if (!filters.includeBelowThreshold) {
    const hidden = filterLeads(leads, { ...filters, includeBelowThreshold: true }).total;
    if (hidden > 0) return { kind: "below-threshold", count: hidden };
  }
  return { kind: "no-match" };
}
