// The audit log: who wrote, edited, approved, copied or rejected what, newest first.
// Rows hold ids and the reviewer's name, never post text, and are kept after retention.
// Cron runs are listed too (actor "cron"), with their counts, since Vercel keeps logs only briefly.

import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { listAudit } from "@/lib/db/queries";
import { actionLabel, describeAuditRow } from "@/lib/utils/audit";
import { formatDate } from "@/lib/utils/format";

const LIMIT = 200;

export default async function AuditPage() {
  const rows = await listAudit(LIMIT);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit log"
        description={`The latest ${LIMIT} actions. A deleted person's link no longer opens.`}
      />
      {rows.length === 0 ? (
        <EmptyState title="Nothing yet">Review actions and daily cron runs will be listed here.</EmptyState>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          {rows.map((row) => {
            const { personId, detail } = describeAuditRow(row);
            return (
              <li key={row.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                <time dateTime={row.at.toISOString()} className="shrink-0 text-xs text-ink-faint sm:w-44 sm:pt-1">
                  {formatDate(row.at)}
                </time>
                <div className="flex min-w-0 items-start gap-2.5">
                  <Avatar name={row.actor} size="sm" />
                  <div className="min-w-0 pt-0.5">
                    <p className="text-ink">
                      <span className="font-medium">{row.actor}</span> {actionLabel(row.action)}
                      {personId && (
                        <>
                          {" · "}
                          <Link href={`/leads/${personId}`} className="text-accent hover:underline">
                            person
                          </Link>
                        </>
                      )}
                    </p>
                    {detail && <p className="mt-0.5 wrap-break-word text-xs text-ink-muted">{detail}</p>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
