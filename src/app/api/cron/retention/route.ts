// GET /api/cron/retention: called once a day by Vercel Cron (see vercel.json).
// Deletes data stored more than 30 days ago, and people with no signals left (D12).

import { runRetention } from "@/lib/pipeline/retention";
import { runCronJob } from "../run-cron-job";

export async function GET(request: Request) {
  return runCronJob(request, "retention", async () => {
    const { cutoff, deleted } = await runRetention();
    return { cutoff: cutoff.toISOString(), deleted };
  });
}
