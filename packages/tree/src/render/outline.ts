import type {
  Block,
  Document,
  Idv,
  Outline,
  OutlineSection,
  PaperId,
  Version,
} from "@arxivv/schema";
import { type SectionInfo, listSections } from "../anchors.ts";
import { inlineToText } from "../inline.ts";
import { countTokens } from "../tokens.ts";
import { contentBlocks, walkBlocks } from "../walk.ts";
import { renderMarkdown, renderSection } from "./markdown.ts";

export interface RenderOutlineInput {
  readonly document: Document;
  readonly id: PaperId;
  readonly version: Version;
  readonly idv: Idv;
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
  readonly primaryCategory: string;
  readonly submittedAt: string;
  readonly abstract: string;
  readonly inferred: Outline["inferred"];
}

const ASSETS = { assetBaseUrl: "assets" };

const outlineSection = (document: Document, info: SectionInfo): OutlineSection => ({
  id: info.id,
  alias: info.alias,
  ...(info.number === undefined ? {} : { number: info.number }),
  title: info.title,
  tokens: countTokens(renderSection(document, info.id, ASSETS) ?? "").approx,
  children: info.children.map((child) => outlineSection(document, child)),
});

const float = (block: Extract<Block, { type: "figure" | "table" }>) => ({
  id: block.id,
  ...(block.number === undefined ? {} : { number: block.number }),
  caption: inlineToText(block.caption),
});

/** Paper overview with per-section token counts. */
export const renderOutline = (input: RenderOutlineInput): Outline => {
  const { document } = input;
  const figures: Array<Outline["figures"][number]> = [];
  const tables: Array<Outline["tables"][number]> = [];
  let equations = 0;
  walkBlocks(contentBlocks(document), (block) => {
    if (block.type === "figure") figures.push(float(block));
    else if (block.type === "table") tables.push(float(block));
    else if (block.type === "equation") equations++;
  });
  return {
    schema: 1,
    id: input.id,
    version: input.version,
    idv: input.idv,
    title: input.title,
    authors: input.authors,
    primaryCategory: input.primaryCategory,
    submittedAt: input.submittedAt,
    inferred: input.inferred,
    tokens: countTokens(renderMarkdown({ document, idv: input.idv, ...ASSETS })),
    abstract: input.abstract,
    sections: listSections(document).map((info) => outlineSection(document, info)),
    figures,
    tables,
    equations,
    references: document.bibliography.length,
  };
};
