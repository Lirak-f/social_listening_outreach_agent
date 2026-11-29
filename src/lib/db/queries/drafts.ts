// Drafts and the review actions on them (ARCHITECTURE.md section 8).
// Each change writes an audit_log row. Audit rows hold ids and the reviewer's name, never
// post text: they outlive the 30-day retention.

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../client";
import { auditLog, drafts, people } from "../schema";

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
