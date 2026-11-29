// GET /api/cron/collect: the daily collector, called once a day by Vercel Cron (see vercel.json).
// Searches the phrase bank of a few event types and stores what it finds (src/lib/pipeline/collect.ts).
// This route skips the login (src/proxy.ts), so CRON_SECRET is its only gate.

import { isCronRequest } from "@/lib/auth";
import { runCollector } from "@/lib/pipeline/collect";

// Fetching plus up to 48 posts of LLM calls (with rate-limit waits) can take a few minutes.
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  try {
    const summary = await runCollector();
    console.log("collect:", JSON.stringify(summary)); // counts only, no post text
    return Response.json(summary);
  } catch (error) {
    console.error("collect failed", error);
    return Response.json({ error: "Collect failed." }, { status: 500 });
  }
}
