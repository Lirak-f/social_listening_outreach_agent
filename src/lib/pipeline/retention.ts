// The retention job: stored data is deleted 30 days after it was stored (D12).
// Called once a day by Vercel Cron through /api/cron/retention.

import { retentionConfig } from "@/config/retention";
import { deleteExpiredData, type DeleteResult } from "@/lib/db/queries";
import { daysBefore } from "@/lib/utils/time";

/** Everything stored before this moment is old enough to delete. */
export function retentionCutoff(now: Date): Date {
  return daysBefore(now, retentionConfig.days);
}

export async function runRetention(
  now = new Date(),
  deleteFn: (cutoff: Date) => Promise<DeleteResult> = deleteExpiredData,
): Promise<{ cutoff: Date; deleted: DeleteResult }> {
  const cutoff = retentionCutoff(now);
  return { cutoff, deleted: await deleteFn(cutoff) };
}
