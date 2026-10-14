// Copies drizzle-kit's SQL files into a flat directory that Alchemy's Neon
// migration runner accepts (it rejects the drizzle-kit 0.x `meta/` layout).
import { mkdir, readdir, rm, copyFile } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const from = join(root, "drizzle");
const to = join(root, "migrations");

await rm(to, { recursive: true, force: true });
await mkdir(to, { recursive: true });
const names = (await readdir(from)).filter((f) => f.endsWith(".sql"));
await Promise.all(names.map((name) => copyFile(join(from, name), join(to, name))));
