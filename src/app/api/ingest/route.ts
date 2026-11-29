// POST /api/ingest: the "Fetch fresh" button. Runs ingest() with the user's keywords.

import { z } from "zod";
import { ingest } from "@/lib/pipeline/ingest";
import { getSession } from "@/lib/session";
import { PLATFORMS } from "@/lib/sources/types";
import { toIngestResponse } from "./response";

const Body = z.object({
  queries: z.array(z.string()).min(1, "Enter at least one keyword."),
  sources: z.array(z.enum(PLATFORMS)).min(1).optional(),
});

export async function POST(request: Request) {
  // The proxy already checks this. Check again here, close to the work (defence in depth).
  if (!(await getSession())) return Response.json({ error: "Not logged in." }, { status: 401 });

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: body.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  }

  try {
    const result = await ingest(body.data.queries, body.data.sources);
    return Response.json(toIngestResponse(result));
  } catch (error) {
    console.error("ingest failed", error);
    const message = error instanceof Error ? error.message : "Ingest failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}
