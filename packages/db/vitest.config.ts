import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    hookTimeout: 60_000, // PGlite WASM startup + migrations on slow CI runners
    testTimeout: 30_000,
  },
});
