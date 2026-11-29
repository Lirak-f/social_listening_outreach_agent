import type { NextConfig } from "next";

// Cache Components is off on purpose: every page in this app is behind a login
// and shows live data, so there is nothing to prerender. See DECISIONS.md D17.
const nextConfig: NextConfig = {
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
