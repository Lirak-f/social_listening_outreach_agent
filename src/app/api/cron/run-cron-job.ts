// What every cron route does around its job: check CRON_SECRET, run the job, log the result,
// keep one row on /audit (Vercel's Hobby plan keeps runtime logs for about an hour), and answer.
// Cron routes skip the login (src/proxy.ts), so CRON_SECRET is their only gate.

import { isCronRequest } from "@/lib/auth";
import { recordCronRun } from "@/lib/db/queries";
import { errorMessage } from "@/lib/utils/errors";

type CronJob = "collect" | "retention";

const FAILED_MESSAGE: Record<CronJob, string> = {
  collect: "Collect failed.",
  retention: "Retention failed.",
};

/**
 * `run` returns the job's summary as plain JSON (counts only, never post text). It is
 * logged, stored on /audit and sent back as the response.
 */
export async function runCronJob(
  request: Request,
  job: CronJob,
  run: () => Promise<Record<string, unknown>>,
): Promise<Response> {
  if (!isCronRequest(request.headers.get("authorization"))) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  try {
    const summary = await run();
    console.log(`${job}:`, JSON.stringify(summary));
    await recordSafely(job, summary);
    return Response.json(summary);
  } catch (error) {
    console.error(`${job} failed`, error);
    await recordSafely(job, { failed: true, error: errorMessage(error) });
    return Response.json({ error: FAILED_MESSAGE[job] }, { status: 500 });
  }
}

/** Keep the run on /audit. If that write fails too, the logs still have the run. */
async function recordSafely(job: CronJob, meta: Record<string, unknown>): Promise<void> {
  try {
    await recordCronRun(job, meta);
  } catch (error) {
    console.error(`${job}: could not write the audit row`, error);
  }
}
