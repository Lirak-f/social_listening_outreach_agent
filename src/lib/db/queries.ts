// Database reads and writes used by the pipeline. Keep SQL here, not in routes or pages.

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Tier } from "@/config/scoring";
import type { LeadRow } from "@/lib/leads";
import type { PersistPlan } from "@/lib/pipeline/persist";
import { personScore, scoreSignal } from "@/lib/pipeline/score";
import { postKey, type Platform } from "@/lib/sources/types";
import { getDb } from "./client";
import { auditLog, drafts, people, posts, processed, signals } from "./schema";

type PostRef = { platform: Platform; externalId: string };

/**
 * Which of these posts did an earlier run already handle? A post counts as seen if it was
 * stored (it had a signal) or listed in `processed` (it had none).
 * Returns their postKey() values.
 */
export async function findSeenKeys(candidates: PostRef[]): Promise<Set<string>> {
  const seen = new Set<string>();
  if (candidates.length === 0) return seen;

  // One pair of queries per platform: WHERE platform = ? AND external_id IN (...)
  const idsByPlatform = new Map<Platform, string[]>();
  for (const { platform, externalId } of candidates) {
    idsByPlatform.set(platform, [...(idsByPlatform.get(platform) ?? []), externalId]);
  }

  const db = getDb();
  for (const [platform, ids] of idsByPlatform) {
    const [storedRows, processedRows] = await Promise.all([
      db
        .select({ externalId: posts.externalId })
        .from(posts)
        .where(and(eq(posts.platform, platform), inArray(posts.externalId, ids))),
      db
        .select({ externalId: processed.externalId })
        .from(processed)
        .where(and(eq(processed.platform, platform), inArray(processed.externalId, ids))),
    ]);
    for (const row of [...storedRows, ...processedRows]) {
      seen.add(postKey({ platform, externalId: row.externalId }));
    }
  }
  return seen;
}

export interface SaveResult {
  people: number;
  posts: number;
  signals: number;
  processed: number;
}

/**
 * Write a PersistPlan (see src/lib/pipeline/persist.ts), then recompute the score of every
 * person it touched from all their stored signals.
 *
 * Neon's HTTP driver cannot keep a transaction open between queries, so:
 * 1. People are upserted first. Safe to repeat: a person row without posts is harmless.
 * 2. Posts, signals and `processed` rows go in one db.batch(), which runs as one transaction.
 *    Post ids are made here, so signals can point at them inside the same batch.
 *    If the batch fails, none of the posts count as seen, and the next run tries them again.
 */
export async function savePersistPlan(plan: PersistPlan, now: Date): Promise<SaveResult> {
  const db = getDb();
  const result: SaveResult = { people: plan.people.length, posts: 0, signals: 0, processed: plan.processed.length };

  const personIds = new Map<string, string>();
  if (plan.people.length > 0) {
    const rows = await db
      .insert(people)
      .values(
        plan.people.map((p) => ({
          platform: p.platform,
          externalId: p.externalId,
          handle: p.handle,
          displayName: p.displayName ?? null,
          profileUrl: p.profileUrl ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: [people.platform, people.externalId],
        // Keep the handle and name current. Score and status are left alone here.
        set: {
          handle: sql`excluded.handle`,
          displayName: sql`excluded.display_name`,
          profileUrl: sql`excluded.profile_url`,
        },
      })
      .returning({ id: people.id, platform: people.platform, externalId: people.externalId });
    for (const row of rows) personIds.set(postKey(row), row.id); // keyed "platform:externalId"
  }

  const postRows: (typeof posts.$inferInsert)[] = [];
  const signalRows: (typeof signals.$inferInsert)[] = [];
  for (const person of plan.people) {
    const personId = personIds.get(postKey(person))!;
    for (const { post, signals: postSignals } of person.posts) {
      const postId = randomUUID();
      postRows.push({
        id: postId,
        personId,
        platform: post.platform,
        externalId: post.externalId,
        url: post.url,
        text: post.text,
        postedAt: post.postedAt,
        lang: post.lang ?? null,
        fromFixture: post.fromFixture ?? false,
      });
      for (const s of postSignals) {
        signalRows.push({
          postId,
          personId,
          type: s.type,
          tier: s.tier,
          subject: s.subject,
          timing: s.timing,
          evidence: s.evidence,
          confidence: s.confidence,
          sensitive: s.sensitive,
          score: s.breakdown.score,
        });
      }
    }
  }

  const statements: BatchItem<"pg">[] = [];
  if (postRows.length > 0) statements.push(db.insert(posts).values(postRows));
  if (signalRows.length > 0) statements.push(db.insert(signals).values(signalRows));
  if (plan.processed.length > 0) {
    statements.push(db.insert(processed).values(plan.processed).onConflictDoNothing());
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  result.posts = postRows.length;
  result.signals = signalRows.length;

  await recomputePersonScores([...personIds.values()], now);
  return result;
}

/** Score each person again from all their stored signals, with today's recency. */
export async function recomputePersonScores(personIds: string[], now: Date): Promise<void> {
  if (personIds.length === 0) return;
  const db = getDb();
  const rows = await db
    .select({
      personId: signals.personId,
      type: signals.type,
      tier: signals.tier,
      subject: signals.subject,
      confidence: signals.confidence,
      postedAt: posts.postedAt,
    })
    .from(signals)
    .innerJoin(posts, eq(posts.id, signals.postId))
    .where(inArray(signals.personId, personIds));

  const byPerson = new Map<string, typeof rows>();
  for (const row of rows) byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);

  await Promise.all(
    personIds.map((id) => {
      const personSignals = byPerson.get(id) ?? [];
      const scored = personSignals.map((s) => ({
        score: scoreSignal({ ...s, tier: s.tier as Tier }, now).score,
        postedAt: s.postedAt,
      }));
      const lastSignalAt = personSignals.length
        ? new Date(Math.max(...personSignals.map((s) => s.postedAt.getTime())))
        : null;
      return db
        .update(people)
        .set({ score: personScore(scored, now), lastSignalAt })
        .where(eq(people.id, id));
    }),
  );
}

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
      },
      post: { id: posts.id, url: posts.url, text: posts.text, postedAt: posts.postedAt, fromFixture: posts.fromFixture },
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

export type DraftRow = typeof drafts.$inferSelect;

/** A person's drafts, newest first. */
export async function listDrafts(personId: string): Promise<DraftRow[]> {
  return getDb().select().from(drafts).where(eq(drafts.personId, personId)).orderBy(desc(drafts.createdAt));
}

/** Store a new draft (status "pending") and log who asked for it, in one transaction. */
export async function insertDraft(
  draft: { personId: string; signalId: string; channel: DraftRow["channel"]; text: string },
  actor: string,
): Promise<string> {
  const db = getDb();
  const id = randomUUID();
  await db.batch([
    db.insert(drafts).values({ id, ...draft }),
    db.insert(auditLog).values({
      actor,
      action: "draft.generate",
      entityType: "draft",
      entityId: id,
      meta: { personId: draft.personId, signalId: draft.signalId },
    }),
  ]);
  return id;
}

export interface DeleteResult {
  drafts: number;
  posts: number; // their signals go with them (on delete cascade)
  signals: number; // signals left over without an old post (none expected, but checked)
  people: number; // people with no signals left
  processed: number;
}

/**
 * The retention job (D12): delete everything stored before `cutoff`, then everyone who has
 * no signal left. One db.batch(), so it runs as one transaction: all of it or none of it.
 * Audit log rows are kept: they hold who did what, not post content.
 */
export async function deleteExpiredData(cutoff: Date): Promise<DeleteResult> {
  const db = getDb();
  const [oldDrafts, oldPosts, oldSignals, emptyPeople, oldProcessed] = await db.batch([
    db.delete(drafts).where(lt(drafts.createdAt, cutoff)).returning({ id: drafts.id }),
    db.delete(posts).where(lt(posts.fetchedAt, cutoff)).returning({ id: posts.id }),
    db.delete(signals).where(lt(signals.createdAt, cutoff)).returning({ id: signals.id }),
    // A person whose last signal is gone is not a lead any more. Their drafts go too (cascade).
    db
      .delete(people)
      .where(notExists(db.select({ one: sql`1` }).from(signals).where(eq(signals.personId, people.id))))
      .returning({ id: people.id }),
    db.delete(processed).where(lt(processed.processedAt, cutoff)).returning({ id: processed.externalId }),
  ]);
  return {
    drafts: oldDrafts.length,
    posts: oldPosts.length,
    signals: oldSignals.length,
    people: emptyPeople.length,
    processed: oldProcessed.length,
  };
}
