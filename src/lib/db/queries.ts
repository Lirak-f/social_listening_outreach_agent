// Database reads and writes used by the pipeline. Keep SQL here, not in routes or pages.

import { and, eq, inArray } from "drizzle-orm";
import { postKey, type Platform } from "@/lib/sources/types";
import { getDb } from "./client";
import { posts, processed } from "./schema";

type PostRef = { platform: Platform; externalId: string };

/**
 * Which of these posts did an earlier run already handle? A post counts as seen if it was
 * stored (it had a signal) or listed in `processed` (it had none).
 * Returns their postKey() values.
 */
export async function findSeenKeys(candidates: PostRef[]): Promise<Set<string>> {
  const seen = new Set<string>();
  if (candidates.length === 0) return seen;

  // One pair of queries per platform: WHERE platform = ? AND external_id IN (...)
  const idsByPlatform = new Map<Platform, string[]>();
  for (const { platform, externalId } of candidates) {
    idsByPlatform.set(platform, [...(idsByPlatform.get(platform) ?? []), externalId]);
  }

  const db = getDb();
  for (const [platform, ids] of idsByPlatform) {
    const [storedRows, processedRows] = await Promise.all([
      db
        .select({ externalId: posts.externalId })
        .from(posts)
        .where(and(eq(posts.platform, platform), inArray(posts.externalId, ids))),
      db
        .select({ externalId: processed.externalId })
        .from(processed)
        .where(and(eq(processed.platform, platform), inArray(processed.externalId, ids))),
    ]);
    for (const row of [...storedRows, ...processedRows]) {
      seen.add(postKey({ platform, externalId: row.externalId }));
    }
  }
  return seen;
}
