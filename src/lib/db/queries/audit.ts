// The audit log: written by review actions and cron runs, read by /audit.

import { desc } from "drizzle-orm";
import { getDb } from "../client";
import { auditLog } from "../schema";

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
