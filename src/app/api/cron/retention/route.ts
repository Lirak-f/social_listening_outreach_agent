// GET /api/cron/retention: called once a day by Vercel Cron (see vercel.json).
// Deletes data stored more than 30 days ago, and people with no signals left (D12).
// This route skips the login (src/proxy.ts), so CRON_SECRET is its only gate.

import { isCronRequest } from "@/lib/auth";
import { recordCronRun } from "@/lib/db/queries";
import { runRetention } from "@/lib/pipeline/retention";

export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  try {
    const { cutoff, deleted } = await runRetention();
    console.log("retention: deleted", JSON.stringify(deleted), "stored before", cutoff.toISOString());
    await record({ cutoff: cutoff.toISOString(), deleted });
    return Response.json({ cutoff: cutoff.toISOString(), deleted });
  } catch (error) {
    console.error("retention failed", error);
    await record({ failed: true, error: error instanceof Error ? error.message : String(error) });
    return Response.json({ error: "Retention failed." }, { status: 500 });
  }
}

/** Keep the run on /audit. If that write fails too, the logs still have the run. */
async function record(meta: Record<string, unknown>): Promise<void> {
  try {
    await recordCronRun("retention", meta);
  } catch (error) {
    console.error("retention: could not write the audit row", error);
  }
}
