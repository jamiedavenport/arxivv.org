import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { testTimeout: 30_000 }, // Workers isolate cold start exceeds the 5 s default on CI
  resolve: { alias: { pg: fileURLToPath(new URL("test/pg-stub.ts", import.meta.url).href) } },
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-10-01",
        bindings: {
          STAGE: "test",
          ARXIVV_VERSION: "0.1.0-test",
          ARXIV_CONTACT: "test@arxivv.org",
          ANTHROPIC_API_KEY: "sk-ant-test",
          AXIOM_TOKEN: "",
          AXIOM_DATASET: "",
        },
        r2Buckets: ["PAPERS"],
        queueProducers: { JOBS: { queueName: "jobs" } },
      },
    }),
  ],
});
