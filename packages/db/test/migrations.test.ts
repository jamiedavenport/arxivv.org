import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL("..", import.meta.url).pathname;
const sqlFiles = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .toSorted();

describe("migrations/", () => {
  it("mirrors drizzle/*.sql (run `bun run db:generate` to refresh)", () => {
    const drizzle = join(root, "drizzle");
    const flat = join(root, "migrations");
    expect(sqlFiles(flat)).toEqual(sqlFiles(drizzle));
    for (const name of sqlFiles(drizzle)) {
      expect(readFileSync(join(flat, name), "utf8")).toBe(
        readFileSync(join(drizzle, name), "utf8"),
      );
    }
  });
});
