// The login rate limit (D41): attempts per hashed IP.

import { and, count, eq, gte, lt } from "drizzle-orm";
import { getDb } from "../client";
import { loginAttempts } from "../schema";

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
