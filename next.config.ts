import type { NextConfig } from "next";

// Cache Components is off on purpose: every page in this app is behind a login
// and shows live data, so there is nothing to prerender. See DECISIONS.md D17.
const nextConfig: NextConfig = {
  // ingest() reads recorded API responses from fixtures/ when a live API fails (D14).
  // Files read at runtime are only deployed if listed here.
  outputFileTracingIncludes: {
    "/api/ingest": ["./fixtures/**/*.json"],
    "/api/cron/collect": ["./fixtures/**/*.json"], // the daily collector (not built yet)
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
