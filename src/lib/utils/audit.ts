// Turn audit_log rows into words for /audit.

import type { AuditRow } from "@/lib/db/queries";
import { pluralize } from "./format";

// Plain words for each action, so the log reads without knowing the code.
const ACTION_LABELS: Record<string, string> = {
  "draft.generate": "wrote a draft",
  "draft.edit": "edited a draft",
  "draft.approve": "approved a draft",
  "draft.unapprove": "moved a draft back to editing",
  "draft.copy": "copied a draft and opened the post",
  "person.dismiss": "rejected a lead (deleted)",
  "person.do_not_contact": "marked a person do not contact",
  "person.contact_allowed": "allowed contact again",
  "cron.collect": "ran the daily collector",
  "cron.retention": "ran the retention job",
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

// What the collect and retention routes put in `meta` (src/app/api/cron/run-cron-job.ts).
type CronRun = { platform: string; fetched: number; analyzed: number; leads: number; recordedPosts: number; errors: string[] };
type CronMeta = { failed?: boolean; error?: string; runs?: CronRun[]; deleted?: Record<string, number> };
type ReviewMeta = { personId?: string; reason?: string };

/** One line of counts for a cron row, e.g. "bluesky: 200 fetched, 32 analyzed, 10 leads". */
export function cronSummary(meta: CronMeta): string {
  if (meta.failed) return `failed: ${meta.error ?? "unknown error"}`;
  if (meta.runs) {
    if (meta.runs.length === 0) return "no sources ran";
    return meta.runs
      .map((run) => {
        const parts = [`${run.fetched} fetched`, `${run.analyzed} analyzed`, pluralize(run.leads, "lead")];
        if (run.recordedPosts > 0) parts.push(`${run.recordedPosts} recorded`);
        if (run.errors.length > 0) parts.push(pluralize(run.errors.length, "error"));
        return `${run.platform}: ${parts.join(", ")}`;
      })
      .join(" · ");
  }
  if (meta.deleted) {
    return `deleted ${Object.entries(meta.deleted).map(([what, n]) => `${n} ${what}`).join(", ")}`;
  }
  return "";
}

/** What /audit shows for one row: who, what, which person (if any), and any details. */
export function describeAuditRow(row: AuditRow): { personId?: string; detail?: string } {
  if (row.entityType === "cron") return { detail: cronSummary((row.meta ?? {}) as CronMeta) || undefined };
  const meta = (row.meta ?? {}) as ReviewMeta;
  return {
    personId: row.entityType === "person" ? row.entityId : meta.personId,
    detail: meta.reason ? `reason: ${meta.reason}` : undefined,
  };
}
