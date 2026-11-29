// GET /api/cron/collect: the daily collector, called once a day by Vercel Cron (see vercel.json).
// Searches the phrase bank of a few event types and stores what it finds (src/lib/pipeline/collect.ts).

import { runCollector } from "@/lib/pipeline/collect";
import { runCronJob } from "../run-cron-job";

// Fetching plus up to 48 posts of LLM calls (with rate-limit waits) can take a few minutes.
export const maxDuration = 300;

export async function GET(request: Request) {
  return runCronJob(request, "collect", async () => ({ ...(await runCollector()) }));
}
