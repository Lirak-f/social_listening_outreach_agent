// The retention job's delete (D12).

import { eq, lt, notExists, sql } from "drizzle-orm";
import { getDb } from "../client";
import { drafts, people, posts, processed, signals } from "../schema";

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
