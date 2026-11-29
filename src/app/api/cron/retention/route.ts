// GET /api/cron/retention: called once a day by Vercel Cron (see vercel.json).
// Deletes data stored more than 30 days ago, and people with no signals left (D12).
// This route skips the login (src/proxy.ts), so CRON_SECRET is its only gate.

import { isCronRequest } from "@/lib/auth";
import { runRetention } from "@/lib/pipeline/retention";

export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  try {
    const { cutoff, deleted } = await runRetention();
    console.log("retention: deleted", JSON.stringify(deleted), "stored before", cutoff.toISOString());
    return Response.json({ cutoff: cutoff.toISOString(), deleted });
  } catch (error) {
    console.error("retention failed", error);
    return Response.json({ error: "Retention failed." }, { status: 500 });
  }
}
