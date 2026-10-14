import { openApiDocument } from "../src/openapi.ts";

declare const Bun: {
  write(path: string, data: string): Promise<number>;
  spawn(cmd: Array<string>, options: { stdout: "inherit" }): { exited: Promise<number> };
};

const target = new URL("../../docs/openapi.json", import.meta.url).pathname;
const version = process.env["ARXIVV_VERSION"] ?? "0.1.0";
await Bun.write(target, `${JSON.stringify(openApiDocument(version), null, 2)}\n`);
const formatted = await Bun.spawn(["bunx", "oxfmt", target], { stdout: "inherit" }).exited;
if (formatted !== 0) throw new Error(`oxfmt exited with ${formatted}`);
console.log(`Wrote ${target}`);
