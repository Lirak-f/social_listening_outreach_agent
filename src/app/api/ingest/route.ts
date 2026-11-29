// POST /api/ingest: the "Fetch fresh" button. Runs ingest() with the user's keywords.

import { z } from "zod";
import { cleanQueries, ingest } from "@/lib/pipeline/ingest";
import { getSession } from "@/lib/session";
import { SOURCE_PLATFORMS } from "@/lib/sources/types";
import { errorMessage } from "@/lib/utils/errors";
import { toIngestResponse } from "./response";

const NO_KEYWORDS = "Enter at least one keyword.";

const Body = z.object({
  // Blank entries like "  " are not keywords, so at least one must have text.
  queries: z.array(z.string()).refine((queries) => cleanQueries(queries).length > 0, NO_KEYWORDS),
  sources: z.array(z.enum(SOURCE_PLATFORMS)).min(1).optional(),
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
    return Response.json({ error: errorMessage(error, "Ingest failed.") }, { status: 500 });
  }
}
