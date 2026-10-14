import type { Block, Document, Inline } from "@arxivv/schema";

export const absurd = (value: never): never => {
  throw new Error(`Unexpected node: ${JSON.stringify(value)}`);
};

export const childBlocks = (block: Block): ReadonlyArray<Block> => {
  switch (block.type) {
    case "section":
    case "theorem":
    case "quote":
      return block.children;
    case "figure":
      return block.children ?? [];
    case "list":
      return block.items.flat();
    case "paragraph":
    case "equation":
    case "table":
    case "code":
    case "raw":
      return [];
    default:
      return absurd(block);
  }
};

/** Pre-order traversal of blocks and all nested blocks. */
export const walkBlocks = (
  blocks: ReadonlyArray<Block>,
  visit: (block: Block, ancestors: ReadonlyArray<Block>) => void,
  ancestors: ReadonlyArray<Block> = [],
): void => {
  for (const block of blocks) {
    visit(block, ancestors);
    walkBlocks(childBlocks(block), visit, [...ancestors, block]);
  }
};

export const contentBlocks = (document: Document): ReadonlyArray<Block> => [
  ...document.body,
  ...document.appendices,
];

/** Pre-order traversal of inline content, including nested spans/cites/refs/links. */
export const walkInlines = (inlines: ReadonlyArray<Inline>, visit: (inline: Inline) => void) => {
  for (const inline of inlines) {
    visit(inline);
    if ("content" in inline) walkInlines(inline.content, visit);
  }
};

/** Inline arrays held directly by a block (not its child blocks). */
export const ownInlines = (block: Block): ReadonlyArray<ReadonlyArray<Inline>> => {
  switch (block.type) {
    case "paragraph":
      return [block.content];
    case "section":
      return [block.title];
    case "figure":
      return [block.caption];
    case "table":
      return [block.caption, ...block.rows.flatMap((row) => row.map((cell) => cell.content))];
    case "theorem":
      return block.title === undefined ? [] : [block.title];
    case "equation":
    case "list":
    case "code":
    case "quote":
    case "raw":
      return [];
    default:
      return absurd(block);
  }
};

/** Footnote ids referenced anywhere inside `blocks`, in order of first use. */
export const footnoteTargets = (blocks: ReadonlyArray<Block>): Array<string> => {
  const seen: Array<string> = [];
  walkBlocks(blocks, (block) => {
    for (const inlines of ownInlines(block)) {
      walkInlines(inlines, (inline) => {
        if (inline.type === "footnoteRef" && !seen.includes(inline.target))
          seen.push(inline.target);
      });
    }
  });
  return seen;
};
