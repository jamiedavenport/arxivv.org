import type { Block, Document, FigureJson, TableJson } from "@arxivv/schema";
import { inlineToText } from "./inline.ts";
import { contentBlocks, walkBlocks, walkInlines } from "./walk.ts";

export interface ListFiguresOptions {
  readonly idv: string;
  readonly assetBaseUrl: string;
}

type Figure = Extract<Block, { type: "figure" }>;

const figureImages = (figure: Figure): Figure["images"] => {
  const images = [...figure.images];
  walkBlocks(figure.children ?? [], (block) => {
    if (block.type === "figure") images.push(...block.images);
  });
  return images;
};

const refTargets = (document: Document): Array<{ paragraph: string; target: string }> => {
  const out: Array<{ paragraph: string; target: string }> = [];
  walkBlocks([...document.abstract, ...contentBlocks(document)], (block) => {
    if (block.type !== "paragraph" || block.id === undefined) return;
    const paragraph = block.id;
    walkInlines(block.content, (inline) => {
      if (inline.type === "ref") out.push({ paragraph, target: inline.target });
    });
  });
  return out;
};

const referencedBy = (
  refs: ReadonlyArray<{ paragraph: string; target: string }>,
  id: string,
): Array<string> => {
  const out: Array<string> = [];
  for (const { paragraph, target } of refs) {
    if ((target === id || target.startsWith(`${id}.`)) && !out.includes(paragraph)) {
      out.push(paragraph);
    }
  }
  return out;
};

/** Figures and tables with absolute image URLs and the paragraphs that reference them. */
export const listFigures = (
  document: Document,
  options: ListFiguresOptions,
): { figures: Array<FigureJson>; tables: Array<TableJson> } => {
  const base = options.assetBaseUrl.replace(/\/+$/u, "");
  const refs = refTargets(document);
  const figures: Array<FigureJson> = [];
  const tables: Array<TableJson> = [];
  walkBlocks(contentBlocks(document), (block) => {
    if (block.type === "figure") {
      figures.push({
        id: block.id,
        ...(block.number === undefined ? {} : { number: block.number }),
        caption: inlineToText(block.caption),
        images: figureImages(block).map((img) =>
          img.alt === undefined
            ? { url: `${base}/${img.src}` }
            : { url: `${base}/${img.src}`, alt: img.alt },
        ),
        referencedBy: referencedBy(refs, block.id),
      });
    } else if (block.type === "table") {
      tables.push({
        id: block.id,
        ...(block.number === undefined ? {} : { number: block.number }),
        caption: inlineToText(block.caption),
        rows: block.rows,
        referencedBy: referencedBy(refs, block.id),
      });
    }
  });
  return { figures, tables };
};
