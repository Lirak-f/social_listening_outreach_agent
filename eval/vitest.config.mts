// Config for `npm run eval`. Kept apart from the unit tests so `npm test` never calls the LLM.
// Vitest is only the TypeScript runner here (it knows the "@/..." alias); the eval is not a test.

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Node 22 reads .env files itself, so no extra package is needed.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the eval then uses whatever is already in the environment.
}

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
  },
  test: {
    include: ["eval/**/*.eval.ts"],
    environment: "node",
    env: { ...process.env } as Record<string, string>,
    testTimeout: 30 * 60 * 1000,
    silent: false, // print the report
  },
});
