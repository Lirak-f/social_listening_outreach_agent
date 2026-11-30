// The read behind the search page and the lead detail page.

import { and, eq, sql, type SQL } from "drizzle-orm";
import type { LeadRow } from "@/lib/leads";
import type { Platform } from "@/lib/sources/types";
import { getDb } from "../client";
import { drafts, people, posts, signals } from "../schema";

/**
 * Every stored signal with its post and person, for the search page and lead detail.
 * Pass `platform` to filter by source, or `personId` for one person.
 * Grouping and scoring happen in code (buildLeads in src/lib/leads.ts).
 */
export async function listLeadRows(filter: { platform?: Platform; personId?: string } = {}): Promise<LeadRow[]> {
  const conditions: SQL[] = [];
  if (filter.platform) conditions.push(eq(people.platform, filter.platform));
  if (filter.personId) conditions.push(eq(people.id, filter.personId));

  return getDb()
    .select({
      person: {
        id: people.id,
        platform: people.platform,
        handle: people.handle,
        displayName: people.displayName,
        profileUrl: people.profileUrl,
        status: people.status,
        doNotContact: people.doNotContact,
        // Whether any draft was written for this person, for the lead's stage (leadStage()).
        hasDraft: sql<boolean>`exists (select 1 from ${drafts} where ${drafts.personId} = ${people.id})`.mapWith(Boolean),
      },
      post: {
        id: posts.id,
        url: posts.url,
        text: posts.text,
        postedAt: posts.postedAt,
        fetchedAt: posts.fetchedAt,
        fromFixture: posts.fromFixture,
      },
      signal: {
        id: signals.id,
        type: signals.type,
        tier: signals.tier,
        subject: signals.subject,
        timing: signals.timing,
        evidence: signals.evidence,
        confidence: signals.confidence,
        sensitive: signals.sensitive,
      },
    })
    .from(signals)
    .innerJoin(posts, eq(posts.id, signals.postId))
    .innerJoin(people, eq(people.id, signals.personId))
    .where(and(...conditions));
}
