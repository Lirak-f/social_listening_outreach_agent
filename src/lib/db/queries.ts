// Database reads and writes used by the pipeline. Keep SQL here, not in routes or pages.

import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, inArray, lt, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Tier } from "@/config/scoring";
import type { LeadRow } from "@/lib/leads";
import type { PersistPlan } from "@/lib/pipeline/persist";
import { personScore, scoreSignal } from "@/lib/pipeline/score";
import { postKey, type NormalizedPost, type Platform } from "@/lib/sources/types";
import { getDb } from "./client";
import { auditLog, doNotContact, drafts, loginAttempts, people, posts, processed, signals } from "./schema";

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

export async function getDraft(draftId: string): Promise<DraftRow | undefined> {
  const [row] = await getDb().select().from(drafts).where(eq(drafts.id, draftId));
  return row;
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

// ---- Review actions (ARCHITECTURE.md section 8). Each one writes an audit_log row. ----
// Audit rows hold ids and the reviewer's name, never post text: they outlive the 30-day retention.

type AuditEntry = typeof auditLog.$inferInsert;

/**
 * Change a draft only if it is in the expected state, so a stale page cannot, say, edit a
 * draft someone else already approved. Returns the draft's person, or undefined if nothing
 * matched. The audit row is written after the update (Neon's HTTP driver has no interactive
 * transactions, and the update must decide whether there is anything to log).
 */
async function updateDraft(
  draftId: string,
  fromStatus: DraftRow["status"][],
  set: Partial<typeof drafts.$inferInsert>,
  audit: Omit<AuditEntry, "entityType" | "entityId">,
  personStatus?: "reviewing" | "contacted",
): Promise<{ personId: string } | undefined> {
  const db = getDb();
  const [row] = await db
    .update(drafts)
    .set(set)
    .where(and(eq(drafts.id, draftId), inArray(drafts.status, fromStatus)))
    .returning({ personId: drafts.personId });
  if (!row) return undefined;
  const meta = { personId: row.personId, ...(audit.meta as object | undefined) };
  const auditRow = db.insert(auditLog).values({ ...audit, entityType: "draft", entityId: draftId, meta });
  if (personStatus) {
    await db.batch([auditRow, db.update(people).set({ status: personStatus }).where(eq(people.id, row.personId))]);
  } else {
    await auditRow;
  }
  return row;
}

export function saveDraftEdit(draftId: string, text: string, actor: string) {
  return updateDraft(draftId, ["pending"], { editedText: text }, { actor, action: "draft.edit", meta: { length: text.length } });
}

export function approveDraft(draftId: string, actor: string) {
  return updateDraft(
    draftId,
    ["pending"],
    { status: "approved", reviewer: actor, reviewedAt: new Date() },
    { actor, action: "draft.approve" },
    "reviewing",
  );
}

/** "Back to editing": an approved draft goes back to pending. */
export function unapproveDraft(draftId: string, actor: string) {
  return updateDraft(draftId, ["approved"], { status: "pending", reviewer: null, reviewedAt: null }, { actor, action: "draft.unapprove" });
}

/** "Copy and open post" was used. The reviewer posts it themselves; the app sends nothing. */
export function markDraftCopied(draftId: string, actor: string) {
  return updateDraft(draftId, ["approved", "actioned"], { status: "actioned" }, { actor, action: "draft.copy" }, "contacted");
}

/** Reject: the person is dismissed, which deletes them with their posts, signals and drafts. */
export async function dismissPerson(personId: string, reason: string, actor: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db.delete(people).where(eq(people.id, personId)).returning({ id: people.id });
  if (deleted.length === 0) return false;
  await db.insert(auditLog).values({
    actor,
    action: "person.dismiss",
    entityType: "person",
    entityId: personId,
    meta: reason ? { reason } : null,
  });
  return true;
}

/**
 * Turn "do not contact" on or off. The choice is kept in `do_not_contact` (platform + author id),
 * which outlives the person row, so a new post cannot bring them back as a lead.
 */
export async function setDoNotContact(personId: string, on: boolean, actor: string): Promise<boolean> {
  const db = getDb();
  const [person] = await db
    .select({ platform: people.platform, externalId: people.externalId })
    .from(people)
    .where(eq(people.id, personId));
  if (!person) return false;
  const key = and(eq(doNotContact.platform, person.platform), eq(doNotContact.externalId, person.externalId));
  await db.batch([
    db.update(people).set({ doNotContact: on }).where(eq(people.id, personId)),
    on
      ? db.insert(doNotContact).values({ ...person, actor }).onConflictDoNothing()
      : db.delete(doNotContact).where(key),
    db.insert(auditLog).values({
      actor,
      action: on ? "person.do_not_contact" : "person.contact_allowed",
      entityType: "person",
      entityId: personId,
    }),
  ]);
  return true;
}

/** Which of these authors are marked do not contact? Returns "platform:authorId" keys. */
export async function findBlockedAuthorKeys(posts: NormalizedPost[]): Promise<Set<string>> {
  const blocked = new Set<string>();
  const idsByPlatform = new Map<Platform, string[]>();
  for (const post of posts) {
    idsByPlatform.set(post.platform, [...(idsByPlatform.get(post.platform) ?? []), post.author.externalId]);
  }
  const db = getDb();
  for (const [platform, ids] of idsByPlatform) {
    const rows = await db
      .select({ externalId: doNotContact.externalId })
      .from(doNotContact)
      .where(and(eq(doNotContact.platform, platform), inArray(doNotContact.externalId, [...new Set(ids)])));
    for (const row of rows) blocked.add(`${platform}:${row.externalId}`);
  }
  return blocked;
}

/**
 * Write one audit row for a cron run (actor "cron"), with its counts in `meta`.
 * Vercel's Hobby plan keeps runtime logs for about an hour, so this is how a run can be
 * checked later, on /audit. `meta` holds counts and error messages only, never post text.
 */
export async function recordCronRun(job: "collect" | "retention", meta: Record<string, unknown>): Promise<void> {
  await getDb().insert(auditLog).values({ actor: "cron", action: `cron.${job}`, entityType: "cron", entityId: job, meta });
}

export type AuditRow = typeof auditLog.$inferSelect;

export async function listAudit(limit = 200): Promise<AuditRow[]> {
  return getDb().select().from(auditLog).orderBy(desc(auditLog.at)).limit(limit);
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

/**
 * Record one login attempt and return how many this client made since `since` (this one
 * included). Also deletes everyone's attempts from before `since`, which keeps the table tiny.
 * One db.batch() (a transaction), and the insert comes before the count, so parallel
 * attempts each see the others and a burst cannot slip past the limit.
 */
export async function recordLoginAttempt(ipKey: string, since: Date): Promise<number> {
  const db = getDb();
  const [, , [{ attempts }]] = await db.batch([
    db.delete(loginAttempts).where(lt(loginAttempts.at, since)),
    db.insert(loginAttempts).values({ ipKey }),
    db
      .select({ attempts: count() })
      .from(loginAttempts)
      .where(and(eq(loginAttempts.ipKey, ipKey), gte(loginAttempts.at, since))),
  ]);
  return attempts;
}

/** A successful login: forget this client's attempts. */
export async function clearLoginAttempts(ipKey: string): Promise<void> {
  await getDb().delete(loginAttempts).where(eq(loginAttempts.ipKey, ipKey));
}
