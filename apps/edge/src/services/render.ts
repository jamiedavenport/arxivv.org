import { arxivUrls } from "@arxivv/arxiv";
import {
  SCHEMA_VERSION,
  type FigureJson,
  type FiguresJson,
  type Inferred,
  type MetadataJson,
  type Outline,
  type PaperJson,
  type ReferencesJson,
  type StoredTree,
} from "@arxivv/schema";
import {
  countTokens,
  listFigures,
  renderMarkdown,
  renderOutline,
  renderSection,
  renderText,
  resolveAnchor,
} from "@arxivv/tree";
import type { Resolved } from "./paper.ts";

export interface RenderInput {
  readonly paper: Resolved;
  readonly tree: StoredTree;
  readonly origin: string;
}

export const assetBaseUrl = ({ paper, origin }: RenderInput) => `${origin}/${paper.idv}/assets`;

const splitAuthors = (authors: string): Array<string> =>
  authors
    .split(/\s*,\s*|\s+and\s+/u)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

export const markdown = (input: RenderInput): string => {
  const { paper, tree } = input;
  const { metadata } = paper;
  return renderMarkdown({
    document: tree.document,
    idv: paper.idv,
    assetBaseUrl: assetBaseUrl(input),
    metadata: {
      title: metadata.title,
      authors: metadata.authors,
      date: paper.submittedAt.slice(0, 10),
      categories: metadata.categories,
      ...(metadata.license === undefined ? {} : { license: metadata.license }),
    },
  });
};

export const text = ({ tree }: RenderInput): string => renderText(tree.document);

const urls = (paper: Resolved, origin: string): PaperJson["urls"] => {
  const base = `${origin}/${paper.idv}`;
  return {
    arxiv: arxivUrls(paper.idv),
    arxivv: {
      json: `${base}.json`,
      md: `${base}.md`,
      txt: `${base}.txt`,
      outline: `${base}/outline.json`,
    },
  };
};

const build = (tree: StoredTree): PaperJson["build"] => ({
  source: tree.source,
  builder: tree.builder,
  builtAt: tree.builtAt,
  quality: tree.quality,
});

const header = (paper: Resolved, origin: string) => ({
  schema: SCHEMA_VERSION,
  id: paper.id,
  version: paper.version,
  latestVersion: paper.latestVersion,
  idv: paper.idv,
  urls: urls(paper, origin),
  metadata: paper.metadata,
});

export const paperJson = (input: RenderInput, inferred: Inferred): PaperJson => ({
  ...header(input.paper, input.origin),
  build: build(input.tree),
  tokens: countTokens(markdown(input)),
  content: input.tree.document,
  inferred,
});

/** `build` and `inferred` only once the tree exists. */
export const metadataJson = (
  paper: Resolved,
  origin: string,
  built?: { readonly tree: StoredTree; readonly inferred: Inferred },
): MetadataJson => ({
  ...header(paper, origin),
  ...(built === undefined ? {} : { build: build(built.tree), inferred: built.inferred }),
});

export const outline = ({ paper, tree }: RenderInput, inferred: Inferred): Outline =>
  renderOutline({
    document: tree.document,
    id: paper.id,
    version: paper.version,
    idv: paper.idv,
    title: paper.metadata.title,
    authors: splitAuthors(paper.metadata.authors),
    primaryCategory: paper.metadata.primaryCategory,
    submittedAt: paper.submittedAt,
    abstract: paper.metadata.abstract,
    inferred:
      inferred.status === "ready"
        ? {
            status: "ready",
            tldr: inferred.fields.tldr,
            contributions: inferred.fields.contributions,
            paperType: inferred.fields.paperType,
          }
        : { status: inferred.status },
  });

export const section = (input: RenderInput, anchor: string): string | undefined =>
  renderSection(input.tree.document, anchor, { assetBaseUrl: assetBaseUrl(input) });

export const references = ({ paper, tree }: RenderInput): ReferencesJson => ({
  schema: SCHEMA_VERSION,
  idv: paper.idv,
  references: tree.document.bibliography,
});

export const figures = (input: RenderInput): FiguresJson => ({
  schema: SCHEMA_VERSION,
  idv: input.paper.idv,
  ...listFigures(input.tree.document, {
    idv: input.paper.idv,
    assetBaseUrl: assetBaseUrl(input),
  }),
});

export const figure = (input: RenderInput, anchor: string): FigureJson | undefined => {
  const hit = resolveAnchor(input.tree.document, anchor);
  if (hit?.kind !== "figure" || !("id" in hit.node)) return undefined;
  const id = hit.node.id;
  return figures(input).figures.find((f) => f.id === id);
};
