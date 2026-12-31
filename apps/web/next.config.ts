import path from "node:path";
import type { NextConfig } from "next";

const repoRoot = path.join(import.meta.dirname, "../..");

const config: NextConfig = {
  // Two dev servers cannot share a build folder, so a second one names its own.
  distDir: process.env.FERN_DIST_DIR || ".next",
  // The shared contract lives above this folder, so the bundler root is the repository.
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
  transpilePackages: ["@fern/theory", "@fern/chart"],
  // Otherwise "next dev" writes an AGENTS.md of its own into this folder.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // It sits on top of the theme button.
  devIndicators: false,
  // No other site may show the app in a frame, where it could trick someone into a click.
  headers: async () => [{ source: "/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }] }],
};

export default config;
