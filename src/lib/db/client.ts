// One Drizzle client over Neon's HTTP driver (one HTTP request per query,
// which suits serverless functions on Vercel).
// Created on first use, so importing this file never needs DATABASE_URL (e.g. at build time).

import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { requireEnv } from "@/lib/env";
import * as schema from "./schema";

let db: NeonHttpDatabase<typeof schema> | undefined;

export function getDb(): NeonHttpDatabase<typeof schema> {
  db ??= drizzle(requireEnv("DATABASE_URL"), { schema });
  return db;
}
