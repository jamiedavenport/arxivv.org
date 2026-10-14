import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { fakeEdge } from "./test/fixture.ts";

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-10-01",
        bindings: {
          STAGE: "test",
          ARXIVV_VERSION: "0.1.0-test",
          AXIOM_TOKEN: "",
          AXIOM_DATASET: "",
        },
        serviceBindings: { EDGE: fakeEdge },
      },
    }),
  ],
});
