import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { testTimeout: 30_000 }, // Workers isolate cold start exceeds the 5 s default on CI
  resolve: { alias: { pg: new URL("test/pg-stub.ts", import.meta.url).pathname } },
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-10-01",
        compatibilityFlags: ["nodejs_compat"],
        bindings: {
          STAGE: "test",
          ARXIVV_VERSION: "0.1.0-test",
          ARXIV_CONTACT: "test@arxivv.org",
          RATE_LIMIT_PER_MINUTE: "60",
          ARXIV_GATE_RPS: "50",
          ARXIV_GATE_BURST: "4",
          MCP_URL: "",
          ANTHROPIC_API_KEY: "",
          AXIOM_TOKEN: "",
          AXIOM_DATASET: "",
        },
        r2Buckets: ["PAPERS"],
        queueProducers: { JOBS: "jobs" },
        durableObjects: { PAPER_BUILDER: "PaperBuilder", ARXIV_GATE: "ArxivGate" },
        ratelimits: { RATE_LIMIT: { namespace_id: "1001", simple: { limit: 60, period: 60 } } },
      },
    }),
  ],
});
