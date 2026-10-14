import type { Block, Document, Inline } from "@arxivv/schema";

export interface Located {
  readonly block: Block;
  readonly section: string | undefined;
}

const absurd = (value: never): never => {
  throw new Error(`Unexpected node: ${JSON.stringify(value)}`);
};

export const inlineText = (inlines: ReadonlyArray<Inline>): string =>
  inlines
    .map((node) => {
      switch (node.type) {
        case "text":
          return node.text;
        case "math":
          return `$${node.latex}$`;
        case "break":
          return "\n";
        case "footnoteRef":
          return "";
        case "span":
        case "cite":
        case "ref":
        case "link":
          return inlineText(node.content);
        default:
          return absurd(node);
      }
    })
    .join("");

const children = (block: Block): ReadonlyArray<Block> => {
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

export const blockText = (block: Block): string => {
  switch (block.type) {
    case "paragraph":
      return inlineText(block.content);
    case "section":
      return [
        [block.number, inlineText(block.title)].filter(Boolean).join(" "),
        ...block.children.map(blockText),
      ].join("\n\n");
    case "equation":
      return `$$${block.latex}$$`;
    case "figure":
      return inlineText(block.caption);
    case "table":
      return [
        inlineText(block.caption),
        ...block.rows.map((row) => row.map((cell) => inlineText(cell.content)).join(" | ")),
      ].join("\n");
    case "code":
      return block.text;
    case "raw":
      return block.markdown;
    case "list":
    case "quote":
    case "theorem":
      return children(block).map(blockText).join("\n\n");
    default:
      return absurd(block);
  }
};

export function* walk(blocks: ReadonlyArray<Block>, section?: string): Generator<Located> {
  for (const block of blocks) {
    yield { block, section };
    yield* walk(children(block), block.type === "section" ? block.id : section);
  }
}

export const walkDocument = (document: Document): Generator<Located> =>
  walk([...document.abstract, ...document.body, ...document.appendices]);

const SUBSECTION_PREFIXES = ["SS", "SSS"];

/** `S3.2.1` → `S3.SS2.SSS1`, `A1.2` → `A1.SS2`. */
export const expandAlias = (anchor: string): string | undefined => {
  const [head, ...rest] = anchor.split(".");
  if (head === undefined || rest.length === 0 || rest.length > SUBSECTION_PREFIXES.length) {
    return undefined;
  }
  if (!rest.every((part) => /^\d+$/u.test(part))) return undefined;
  return [head, ...rest.map((part, i) => `${SUBSECTION_PREFIXES[i]}${part}`)].join(".");
};

const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

const NUMBERED = /^(?<kind>[EFT])(?<number>\d+)$/u;
const NUMBERED_TYPE: Readonly<Record<string, Block["type"]>> = {
  E: "equation",
  F: "figure",
  T: "table",
};

export const findBlock = (document: Document, anchor: string): Located | undefined => {
  const located = [...walkDocument(document)];
  const alias = expandAlias(anchor);
  const byId =
    located.find(({ block }) => "id" in block && block.id === anchor) ??
    located.find(({ block }) => alias !== undefined && "id" in block && block.id === alias);
  if (byId !== undefined) return byId;
  const groups = NUMBERED.exec(anchor)?.groups;
  if (groups !== undefined) {
    const type = NUMBERED_TYPE[groups["kind"] ?? ""];
    return located.find(
      ({ block }) =>
        block.type === type &&
        "number" in block &&
        block.number?.replaceAll(/[()]/gu, "") === groups["number"],
    );
  }
  const slug = slugify(anchor);
  return located.find(
    ({ block }) => block.type === "section" && slugify(inlineText(block.title)) === slug,
  );
};
