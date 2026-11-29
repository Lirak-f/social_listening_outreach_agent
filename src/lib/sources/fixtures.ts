// Recorded API responses in fixtures/<platform>/*.json, used when a live API fails or when
// USE_FIXTURES=true (D14). Each file says which query it was recorded for.
// next.config.ts ships the fixtures folder with the routes that call ingest().

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Platform } from "./types";

const FixtureFile = z.object({
  query: z.string(),
  recordedAt: z.string(),
  response: z.unknown(),
});
export type Fixture = z.infer<typeof FixtureFile>;

/** Case, quotes and extra spaces do not matter: `Got the keys` matches `"got the keys"`. */
export function matchKey(query: string): string {
  return query.toLowerCase().replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
}

/** The recording for this platform and query, or undefined if there is none. */
export function findFixture(platform: Platform, query: string, root = process.cwd()): Fixture | undefined {
  const dir = path.join(root, "fixtures", platform);
  if (!existsSync(dir)) return undefined;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    const fixture = FixtureFile.safeParse(JSON.parse(readFileSync(path.join(dir, file), "utf8")));
    if (fixture.success && matchKey(fixture.data.query) === matchKey(query)) return fixture.data;
  }
  return undefined;
}
