// Shown when a lead page's person does not exist (notFound() in page.tsx).

import Link from "next/link";
import { retentionConfig } from "@/config/retention";

export default function LeadNotFound() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <h1 className="text-xl font-semibold">This person is not stored</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        They were rejected, or their data was deleted {retentionConfig.days} days after it was stored. The audit log
        still lists what was done.
      </p>
      <p className="mt-4 flex gap-3 text-sm">
        <Link href="/" className="underline">
          Back to leads
        </Link>
        <Link href="/audit" className="underline">
          Audit log
        </Link>
      </p>
    </main>
  );
}
