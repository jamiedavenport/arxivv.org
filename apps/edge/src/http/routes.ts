import { CONTENT_TYPES } from "./headers.ts";

export type Format = keyof typeof CONTENT_TYPES;

export type Resource =
  | { readonly type: "paper"; readonly format: Format }
  | { readonly type: "outline" }
  | { readonly type: "metadata" }
  | { readonly type: "references" }
  | { readonly type: "figures" }
  | { readonly type: "figure"; readonly anchor: string }
  | { readonly type: "section"; readonly anchor: string }
  | { readonly type: "asset"; readonly path: string };

export type Param = "section" | "figure" | "asset";

export interface RouteDef {
  readonly operationId: string;
  /** OpenAPI path template. */
  readonly path: string;
  readonly tag: "Papers" | "Parts";
  readonly summary: string;
  readonly description: string;
  readonly contentType: string;
  readonly schema?: "paper" | "metadata" | "outline" | "references" | "figures" | "figure";
  readonly param?: Param;
  /** Whether the body carries `inferred` (so the pending cache rule applies). */
  readonly inferred: boolean;
  /** Whether `Prefer: wait` / `?wait` is honoured. */
  readonly wait: boolean;
  /** Whether a missing tree can be built (and so `respond-async` applies). */
  readonly builds: boolean;
  readonly suffix: string;
  readonly resource: (groups: Readonly<Record<string, string>>) => Resource;
}

const paper = (format: Format, summary: string, description: string): RouteDef => ({
  operationId: `getPaper${format === "md" ? "Markdown" : format === "json" ? "Json" : "Text"}`,
  path: `/{idv}.${format}`,
  tag: "Papers",
  summary,
  description,
  contentType: CONTENT_TYPES[format],
  ...(format === "json" ? { schema: "paper" as const } : {}),
  inferred: format === "json",
  wait: format === "json",
  builds: true,
  suffix: String.raw`\.${format}`,
  resource: () => ({ type: "paper", format }),
});

export const ROUTES: ReadonlyArray<RouteDef> = [
  paper(
    "md",
    "Paper as Markdown",
    "The whole paper rendered from the document tree: YAML front matter, `# Title`, `## Abstract`, body sections with `{#anchor}` heading ids, LaTeX math, GFM tables, footnotes and a numbered `## References` list.",
  ),
  paper(
    "json",
    "Paper as JSON",
    "Metadata, build info, approximate token count, the full document tree and inferred fields (`schema: 1`).",
  ),
  paper(
    "txt",
    "Paper as plain text",
    "The Markdown rendering with formatting stripped; math is kept as LaTeX.",
  ),
  {
    operationId: "getMetadata",
    path: "/{idv}/metadata.json",
    tag: "Parts",
    summary: "Paper metadata",
    description:
      "arXiv metadata and URLs without building the paper. `build` and `inferred` are present only once the tree has been built; this endpoint never triggers a build and ignores `Prefer`.",
    contentType: CONTENT_TYPES.json,
    schema: "metadata",
    inferred: true,
    wait: false,
    builds: false,
    suffix: String.raw`/metadata\.json`,
    resource: () => ({ type: "metadata" }),
  },
  {
    operationId: "getOutline",
    path: "/{idv}/outline.json",
    tag: "Parts",
    summary: "Paper outline",
    description:
      "Title, authors, abstract, inferred summary, and the section tree with per-section token counts, plus figure/table captions and counts.",
    contentType: CONTENT_TYPES.json,
    schema: "outline",
    inferred: true,
    wait: true,
    builds: true,
    suffix: String.raw`/outline\.json`,
    resource: () => ({ type: "outline" }),
  },
  {
    operationId: "getSection",
    path: "/{idv}/sections/{anchor}.md",
    tag: "Parts",
    summary: "One section as Markdown",
    description:
      "Markdown for one section subtree, heading included. `anchor` is a LaTeXML id (`S3.SS2`), a short alias (`S3.2`) or a slug (`introduction`).",
    contentType: CONTENT_TYPES.md,
    param: "section",
    inferred: false,
    wait: false,
    builds: true,
    suffix: String.raw`/sections/(?<anchor>[^/]+)\.md`,
    resource: (g) => ({ type: "section", anchor: g["anchor"] ?? "" }),
  },
  {
    operationId: "getReferences",
    path: "/{idv}/references.json",
    tag: "Parts",
    summary: "Bibliography",
    description: "Every reference with its text, inline content and any arXiv id, DOI or URL.",
    contentType: CONTENT_TYPES.json,
    schema: "references",
    inferred: false,
    wait: false,
    builds: true,
    suffix: String.raw`/references\.json`,
    resource: () => ({ type: "references" }),
  },
  {
    operationId: "getFigures",
    path: "/{idv}/figures.json",
    tag: "Parts",
    summary: "Figures and tables",
    description:
      "Every figure (captions, absolute image URLs) and table (cells), with the paragraphs that reference each.",
    contentType: CONTENT_TYPES.json,
    schema: "figures",
    inferred: false,
    wait: false,
    builds: true,
    suffix: String.raw`/figures\.json`,
    resource: () => ({ type: "figures" }),
  },
  {
    operationId: "getFigure",
    path: "/{idv}/figures/{anchor}.json",
    tag: "Parts",
    summary: "One figure",
    description: "One figure by LaTeXML id (`S3.F1`) or number alias (`F2`).",
    contentType: CONTENT_TYPES.json,
    schema: "figure",
    param: "figure",
    inferred: false,
    wait: false,
    builds: true,
    suffix: String.raw`/figures/(?<anchor>[^/]+)\.json`,
    resource: (g) => ({ type: "figure", anchor: g["anchor"] ?? "" }),
  },
  {
    operationId: "getAsset",
    path: "/{idv}/assets/{path}",
    tag: "Parts",
    summary: "Figure image or other HTML asset",
    description:
      "A file referenced by the arXiv HTML (e.g. `Figures/ModalNet-21.png`), mirrored asynchronously after the first build. 404 until mirrored.",
    contentType: "application/octet-stream",
    param: "asset",
    inferred: false,
    wait: false,
    builds: false,
    suffix: "/assets/(?<path>.+)",
    resource: (g) => ({ type: "asset", path: g["path"] ?? "" }),
  },
];

/**
 * Loose paper-ref shapes, so `/1706.0376.md` reaches the handler and gets a 400
 * `invalid-id` while arXiv paths (`/abs/...`, `/a/name.json`) fall through to the proxy.
 */
const REF = String.raw`(?<ref>\d[\d.v]*?|[a-z-]+(?:\.[A-Za-z]{2})?/\d[\dv]*)`;

const MATCHERS = ROUTES.map((def) => ({ def, regex: new RegExp(`^/${REF}${def.suffix}$`, "u") }));

export interface RouteMatch {
  readonly def: RouteDef;
  readonly ref: string;
  readonly resource: Resource;
  /** The path after the ref (e.g. `/sections/S3.2.md`), used for the canonical URL. */
  readonly rest: string;
}

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const matchRoute = (pathname: string): RouteMatch | undefined => {
  for (const { def, regex } of MATCHERS) {
    const groups = regex.exec(pathname)?.groups;
    const ref = groups?.["ref"];
    if (groups === undefined || ref === undefined) continue;
    const decoded = Object.fromEntries(
      Object.entries(groups).map(([key, value]) => [key, decode(value)]),
    );
    return { def, ref, resource: def.resource(decoded), rest: pathname.slice(1 + ref.length) };
  }
  return undefined;
};
