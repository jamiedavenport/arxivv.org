import type { Block, Document, Footnote, Reference } from "@arxivv/schema";
import { inlineToText } from "./inline.ts";
import { childBlocks, contentBlocks, walkBlocks } from "./walk.ts";

export { inlineToText };

export type AnchorKind =
  | "section"
  | "paragraph"
  | "equation"
  | "figure"
  | "table"
  | "theorem"
  | "reference"
  | "footnote";

export interface Anchor {
  readonly node: Block | Reference | Footnote;
  readonly kind: AnchorKind;
}

export interface SectionInfo {
  readonly id: string;
  readonly alias: string;
  readonly number?: string;
  readonly title: string;
  readonly level: 1 | 2 | 3 | 4;
  readonly children: ReadonlyArray<SectionInfo>;
}

/** `Scaled Dot-Product Attention` → `scaled-dot-product-attention`. */
export const slugify = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");

/** `S3.SS2` → `S3.2`, `S3.SS2.SSS1` → `S3.2.1`, `A1.SS2` → `A1.2`. */
export const sectionAlias = (id: string): string =>
  id.replace(/\.SSS(\d+)/gu, ".$1").replace(/\.SS(\d+)/gu, ".$1");

const sectionsIn = (blocks: ReadonlyArray<Block>): Array<SectionInfo> =>
  blocks.flatMap((block): Array<SectionInfo> => {
    if (block.type !== "section") return sectionsIn(childBlocks(block));
    return [
      {
        id: block.id,
        alias: sectionAlias(block.id),
        ...(block.number === undefined ? {} : { number: block.number }),
        title: inlineToText(block.title),
        level: block.level,
        children: sectionsIn(block.children),
      },
    ];
  });

/** Section tree of body and appendices with plain-text titles. */
export const listSections = (document: Document): Array<SectionInfo> =>
  sectionsIn(contentBlocks(document));

interface Index {
  readonly byId: Map<string, Anchor>;
  readonly byAlias: Map<string, Anchor>;
  readonly bySlug: Map<string, Anchor>;
  readonly numbered: Record<"F" | "T" | "E", Map<string, Anchor>>;
}

const BLOCK_KINDS: Partial<Record<Block["type"], AnchorKind>> = {
  section: "section",
  paragraph: "paragraph",
  equation: "equation",
  figure: "figure",
  table: "table",
  theorem: "theorem",
};

const NUMBERED_PREFIX: Partial<Record<Block["type"], "F" | "T" | "E">> = {
  figure: "F",
  table: "T",
  equation: "E",
};

const indexes = new WeakMap<Document, Index>();

const add = <K, V>(map: Map<K, V>, key: K, value: V) => {
  if (!map.has(key)) map.set(key, value);
};

const buildIndex = (document: Document): Index => {
  const index: Index = {
    byId: new Map(),
    byAlias: new Map(),
    bySlug: new Map(),
    numbered: { F: new Map(), T: new Map(), E: new Map() },
  };
  const visit = (block: Block) => {
    const kind = BLOCK_KINDS[block.type];
    if (kind === undefined || !("id" in block) || block.id === undefined) return;
    const anchor: Anchor = { node: block, kind };
    add(index.byId, block.id, anchor);
    if (block.type === "section") {
      add(index.byAlias, sectionAlias(block.id), anchor);
      const slug = slugify(inlineToText(block.title));
      if (slug.length > 0) add(index.bySlug, slug, anchor);
    }
    const prefix = NUMBERED_PREFIX[block.type];
    if (prefix !== undefined && "number" in block && block.number !== undefined) {
      add(index.numbered[prefix], block.number, anchor);
    }
  };
  walkBlocks([...document.abstract, ...contentBlocks(document)], visit);
  for (const ref of document.bibliography)
    add(index.byId, ref.id, { node: ref, kind: "reference" });
  for (const note of document.footnotes) {
    add(index.byId, note.id, { node: note, kind: "footnote" });
    walkBlocks(note.content, visit);
  }
  return index;
};

const indexOf = (document: Document): Index => {
  let index = indexes.get(document);
  if (index === undefined) {
    index = buildIndex(document);
    indexes.set(document, index);
  }
  return index;
};

const NUMBERED = /^([FTE])(\d[\w.-]*)$/u;

const isPrefix = (value: string | undefined): value is "F" | "T" | "E" =>
  value === "F" || value === "T" || value === "E";

/** Resolve an exact id, a short section alias, `F2`/`T1`/`E5`, or a section slug. */
export const resolveAnchor = (document: Document, ref: string): Anchor | undefined => {
  const index = indexOf(document);
  const exact = index.byId.get(ref) ?? index.byAlias.get(ref);
  if (exact !== undefined) return exact;
  const numbered = NUMBERED.exec(ref);
  if (numbered !== null) {
    const [, prefix, number = ""] = numbered;
    const hit = isPrefix(prefix) ? index.numbered[prefix].get(number) : undefined;
    if (hit !== undefined) return hit;
  }
  const slug = slugify(ref);
  return slug.length > 0 ? index.bySlug.get(slug) : undefined;
};
