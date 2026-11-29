// The audit log: who wrote, edited, approved, copied or rejected what, newest first.
// Rows hold ids and the reviewer's name, never post text, and are kept after retention.

import Link from "next/link";
import { listAudit } from "@/lib/db/queries";
import { AppHeader } from "../app-header";
import { formatDate } from "../lead-ui";

const LIMIT = 200;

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
};

export default async function AuditPage() {
  const rows = await listAudit(LIMIT);
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <AppHeader />
      <h1 className="mt-6 text-xl font-semibold">Audit log</h1>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        The latest {LIMIT} actions. A deleted person&apos;s link no longer opens.
      </p>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm">Nothing yet.</p>
      ) : (
        <ul className="mt-4 flex flex-col divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
          {rows.map((row) => {
            const meta = (row.meta ?? {}) as { personId?: string; reason?: string };
            const personId = row.entityType === "person" ? row.entityId : meta.personId;
            return (
              <li key={row.id} className="py-2">
                <span className="text-zinc-500">{formatDate(row.at)}</span> · <strong>{row.actor}</strong>{" "}
                {ACTION_LABELS[row.action] ?? row.action}
                {personId && (
                  <>
                    {" "}
                    ·{" "}
                    <Link href={`/leads/${personId}`} className="underline">
                      person
                    </Link>
                  </>
                )}
                {meta.reason && <span className="text-zinc-500"> · reason: {meta.reason}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
