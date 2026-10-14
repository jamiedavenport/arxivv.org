import { type Block, type Document, Idv } from "@arxivv/schema";
import { buildTree, inlineToText, resolveAnchor } from "../src/index.ts";
import adam from "./fixtures/1412.6980v9.html?raw";
import attention from "./fixtures/1706.03762v7.html?raw";
import tot from "./fixtures/2305.10601v2.html?raw";
import sectors from "./fixtures/2401.00001v1.html?raw";
import theorems from "./fixtures/2610.13987v1.html?raw";
import hepth from "./fixtures/hep-th_9901001v1.html?raw";

export const FIXTURES = {
  attention: { html: attention, idv: Idv.make("1706.03762v7") },
  hepth: { html: hepth, idv: Idv.make("hep-th/9901001v1") },
  tot: { html: tot, idv: Idv.make("2305.10601v2") },
  theorems: { html: theorems, idv: Idv.make("2610.13987v1") },
  sectors: { html: sectors, idv: Idv.make("2401.00001v1") },
  adam: { html: adam, idv: Idv.make("1412.6980v9") },
} as const;

export type FixtureName = keyof typeof FIXTURES;

export const FIXTURE_NAMES: ReadonlyArray<FixtureName> = [
  "attention",
  "hepth",
  "tot",
  "theorems",
  "sectors",
  "adam",
];

export const isBlockOf = <T extends Block["type"]>(
  node: unknown,
  type: T,
): node is Extract<Block, { type: T }> =>
  typeof node === "object" && node !== null && "type" in node && node.type === type;

/** Resolve `ref` and require a block of `type`. */
export const blockAt = <T extends Block["type"]>(
  document: Document,
  ref: string,
  type: T,
): Extract<Block, { type: T }> => {
  const node = resolveAnchor(document, ref)?.node;
  if (!isBlockOf(node, type)) throw new Error(`${ref} is not a ${type}`);
  return node;
};

export const paragraphText = (block: Block | undefined): string =>
  isBlockOf(block, "paragraph") ? inlineToText(block.content) : "";

const cache = new Map<FixtureName, ReturnType<typeof buildTree>>();

export const load = (name: FixtureName) => {
  let built = cache.get(name);
  if (built === undefined) {
    const { html, idv } = FIXTURES[name];
    built = buildTree(html, { idv });
    cache.set(name, built);
  }
  return built;
};
