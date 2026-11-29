// Review actions on a person: reject (delete) and do not contact. Each writes an audit row.

import { and, eq } from "drizzle-orm";
import { getDb } from "../client";
import { auditLog, doNotContact, people } from "../schema";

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
