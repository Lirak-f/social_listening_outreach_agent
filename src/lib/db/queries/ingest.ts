// Reads and writes for ingest(): which posts were seen, who is blocked, and saving a run.

import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Tier } from "@/config/scoring";
import type { PersistPlan } from "@/lib/pipeline/persist";
import { personScore, scoreSignal } from "@/lib/pipeline/score";
import { authorKey, postKey, type NormalizedPost, type Platform } from "@/lib/sources/types";
import { groupBy } from "@/lib/utils/collections";
import { getDb } from "../client";
import { doNotContact, people, posts, processed, signals } from "../schema";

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
  const db = getDb();
  for (const [platform, refs] of groupBy(candidates, (c) => c.platform)) {
    const ids = refs.map((r) => r.externalId);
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

  const byPerson = groupBy(rows, (row) => row.personId);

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

/** Which of these authors are marked do not contact? Returns "platform:authorId" keys. */
export async function findBlockedAuthorKeys(candidates: NormalizedPost[]): Promise<Set<string>> {
  const blocked = new Set<string>();
  const db = getDb();
  for (const [platform, platformPosts] of groupBy(candidates, (post) => post.platform)) {
    const ids = [...new Set(platformPosts.map((post) => post.author.externalId))];
    const rows = await db
      .select({ externalId: doNotContact.externalId })
      .from(doNotContact)
      .where(and(eq(doNotContact.platform, platform), inArray(doNotContact.externalId, ids)));
    for (const row of rows) blocked.add(authorKey({ platform, externalId: row.externalId }));
  }
  return blocked;
}
