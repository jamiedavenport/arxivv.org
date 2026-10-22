import { parsePaperRef, type PaperRef } from "@arxivv/schema";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { Effect, Schema } from "effect";
import * as z from "zod";
import { Edge, type EdgeError } from "./edge.ts";
import { blockText, findBlock, inlineText, walkDocument } from "./tree.ts";

export type Run = (effect: Effect.Effect<CallToolResult, never, Edge>) => Promise<CallToolResult>;

export class ToolError extends Schema.TaggedError<ToolError>()("ToolError", {
  detail: Schema.String,
}) {}

const CANONICAL = "https://arxivv.org";
const DEFAULT_MAX_TOKENS = 8000;
const SNIPPET_RADIUS = 150;

const paper = z
  .string()
  .min(1)
  .describe(
    "arXiv paper id, with or without version: `1706.03762`, `1706.03762v7` or `hep-th/9901001`. Without a version the latest version is used.",
  );
const anchor = (what: string) => z.string().min(1).describe(what);
const wait = z
  .number()
  .int()
  .min(0)
  .max(60)
  .optional()
  .describe(
    "Seconds to wait (max 60) for AI-inferred fields (TL;DR, contributions, paper type) if they are still `pending`. Omit to return immediately.",
  );

const date = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .describe(`${what} v1 submission date, \`YYYY-MM-DD\` (UTC), inclusive.`);

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });
const json = (value: unknown): CallToolResult => text(JSON.stringify(value, null, 2));
const failure = (detail: string): CallToolResult => ({
  content: [{ type: "text", text: detail }],
  isError: true,
});

const parseRef = (input: string): Effect.Effect<PaperRef, ToolError> => {
  const ref = parsePaperRef(input.trim());
  return ref === undefined
    ? Effect.fail(
        new ToolError({
          detail: `Invalid arXiv id "${input}". Use forms like 1706.03762, 1706.03762v7 or hep-th/9901001.`,
        }),
      )
    : Effect.succeed(ref);
};

const handle = <A>(
  name: string,
  effect: Effect.Effect<A, EdgeError | ToolError, Edge>,
  render: (value: A) => CallToolResult,
): Effect.Effect<CallToolResult, never, Edge> =>
  effect.pipe(
    Effect.map(render),
    Effect.catchTags({
      EdgeError: (error) => Effect.succeed(failure(`${error.code}: ${error.detail}`)),
      ToolError: (error) => Effect.succeed(failure(error.detail)),
    }),
    Effect.withSpan("mcp.tool", { attributes: { "mcp.tool": name } }),
  );

const tool = <A>(
  name: string,
  input: string,
  body: (ref: PaperRef) => Effect.Effect<A, EdgeError | ToolError, Edge>,
  render: (value: A) => CallToolResult,
): Effect.Effect<CallToolResult, never, Edge> =>
  handle(
    name,
    parseRef(input).pipe(
      Effect.tap((ref) =>
        Effect.annotateCurrentSpan({
          "arxiv.id": ref.id,
          ...(ref.version === undefined ? {} : { "arxiv.version": ref.version }),
        }),
      ),
      Effect.flatMap(body),
    ),
    render,
  );

const annotateVersion = (version: number) =>
  Effect.annotateCurrentSpan({ "arxiv.version": version });

export const truncate = (markdown: string, maxTokens: number, source: string): string => {
  const budget = maxTokens * 4;
  if (markdown.length <= budget) return markdown;
  const more = Math.ceil((markdown.length - budget) / 4);
  return `${markdown.slice(0, budget)}\n\n…[truncated: ${more} more tokens; fetch ${source}]`;
};

const snippet = (value: string, at: number, length: number): string => {
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(value.length, at + length + SNIPPET_RADIUS);
  return `${start > 0 ? "…" : ""}${value.slice(start, end)}${end < value.length ? "…" : ""}`;
};

const occurrences = (haystack: string, needle: string): number => {
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    count += 1;
  }
  return count;
};

export const makeServer = (run: Run, version: string): McpServer => {
  const server = new McpServer({ name: "arxivv", version });
  const readOnly = { readOnlyHint: true, openWorldHint: true } as const;

  server.registerTool(
    "outline",
    {
      title: "Paper outline",
      description:
        "Start here. Returns a one-call overview of an arXiv paper as JSON: title, authors, abstract, AI-inferred TL;DR, contributions and paper type (status `pending` until enrichment finishes), the section tree with anchors (e.g. `S3.SS2`, alias `S3.2`) and approximate token counts, plus the list of figures and tables and counts of equations and references. Use it to plan which sections to `read` instead of fetching the whole paper.",
      inputSchema: z.object({ paper, wait }),
      annotations: readOnly,
    },
    ({ paper: input, wait: seconds }) =>
      run(
        tool(
          "outline",
          input,
          (ref) =>
            Edge.use((edge) => edge.outline(ref, { wait: seconds })).pipe(
              Effect.tap((outline) => annotateVersion(outline.version)),
            ),
          json,
        ),
      ),
  );

  server.registerTool(
    "read",
    {
      title: "Read section",
      description:
        "Returns the markdown of one section of an arXiv paper (heading, paragraphs, `$...$` math, figures, tables, citations). Use the section anchors from `outline`: a LaTeXML id (`S3.SS2`), a numeric alias (`S3.2`), or a title slug (`introduction`). Output longer than `maxTokens` is truncated with a note telling you how many tokens were cut.",
      inputSchema: z.object({
        paper,
        anchor: anchor("Section anchor: `S3`, `S3.SS2`, `S3.2`, `A1` or a title slug."),
        maxTokens: z
          .number()
          .int()
          .min(100)
          .max(100_000)
          .optional()
          .describe(`Approximate token budget (chars/4). Default ${DEFAULT_MAX_TOKENS}.`),
      }),
      annotations: readOnly,
    },
    ({ paper: input, anchor: section, maxTokens }) =>
      run(
        tool(
          "read",
          input,
          (ref) => Edge.use((edge) => edge.section(ref, section)),
          ({ idv, markdown }) =>
            text(
              truncate(markdown, maxTokens ?? DEFAULT_MAX_TOKENS, `/${idv}/sections/${section}.md`),
            ),
        ),
      ),
  );

  server.registerTool(
    "cite",
    {
      title: "Quote a passage",
      description:
        "Returns the exact plain text of one paragraph (e.g. `S3.SS2.p3`) or section (e.g. `S3.2`) as JSON `{ text, url, anchor }`: `url` is the stable markdown URL of the containing section and `anchor` the resolved paragraph or section id. Use it to quote the paper verbatim and link the source. Paragraph anchors come from `search_paper` results.",
      inputSchema: z.object({
        paper,
        anchor: anchor("Paragraph id (`S3.SS2.p3`) or section anchor (`S3.SS2`, `S3.2`)."),
      }),
      annotations: readOnly,
    },
    ({ paper: input, anchor: target }) =>
      run(
        tool(
          "cite",
          input,
          (ref) =>
            Effect.gen(function* () {
              const doc = yield* Edge.use((edge) => edge.paper(ref));
              yield* annotateVersion(doc.version);
              const found = findBlock(doc.content, target);
              if (found === undefined || !("id" in found.block)) {
                return yield* new ToolError({ detail: `No paragraph or section "${target}".` });
              }
              const id = found.block.id ?? target;
              const sectionId = found.block.type === "section" ? id : (found.section ?? id);
              return {
                text: blockText(found.block),
                url: `${CANONICAL}/${doc.idv}/sections/${sectionId}.md`,
                anchor: id,
              };
            }),
          json,
        ),
      ),
  );

  server.registerTool(
    "references",
    {
      title: "Bibliography",
      description:
        "Returns the paper's bibliography as JSON, each entry with its id (`bib.bib12`), number, plain text, and resolved `arxivId`, `doi` and `url` when present. Pass `id` (`bib.bib12` or the number `12`) to get a single entry, e.g. to resolve a citation seen in `read` output.",
      inputSchema: z.object({
        paper,
        id: z
          .string()
          .min(1)
          .optional()
          .describe("Reference id (`bib.bib12`) or number (`12`). Omit for all references."),
      }),
      annotations: readOnly,
    },
    ({ paper: input, id }) =>
      run(
        tool(
          "references",
          input,
          (ref) =>
            Effect.gen(function* () {
              const { idv, references } = yield* Edge.use((edge) => edge.references(ref));
              if (id === undefined) return { idv, references };
              const wanted = id.replaceAll(/[[\]]/gu, "");
              const entry = references.find((r) => r.id === wanted || r.number === wanted);
              return entry ?? (yield* new ToolError({ detail: `No reference "${id}" in ${idv}.` }));
            }),
          json,
        ),
      ),
  );

  server.registerTool(
    "figure",
    {
      title: "Figure or table",
      description:
        "Returns one figure as JSON: id, number, caption, absolute image URLs and the ids of paragraphs that reference it. Anchor is the LaTeXML id (`S3.F1`) or `F{n}` by number (`F2`). Tables work too (`S4.T1`, `T1`) and include their cells.",
      inputSchema: z.object({
        paper,
        anchor: anchor("Figure id (`S3.F1`) or number (`F2`); tables: `S4.T1` or `T1`."),
      }),
      annotations: readOnly,
    },
    ({ paper: input, anchor: target }) =>
      run(
        tool(
          "figure",
          input,
          (ref) =>
            Effect.gen(function* () {
              const { idv, figures, tables } = yield* Edge.use((edge) => edge.figures(ref));
              const numbered = /^(?<kind>[FT])(?<n>\d+)$/u.exec(target)?.groups;
              const match = (float: { readonly id: string; readonly number?: string }) =>
                float.id === target || (numbered !== undefined && float.number === numbered["n"]);
              const found =
                numbered?.["kind"] === "T"
                  ? tables.find(match)
                  : (figures.find(match) ?? tables.find((t) => t.id === target));
              return (
                found ??
                (yield* new ToolError({ detail: `No figure or table "${target}" in ${idv}.` }))
              );
            }),
          json,
        ),
      ),
  );

  server.registerTool(
    "equation",
    {
      title: "Equation",
      description:
        "Returns one display equation as JSON `{ id, number, latex }`. Anchor is the LaTeXML id (`S3.E1`) or `E{n}` by equation number (`E5`).",
      inputSchema: z.object({
        paper,
        anchor: anchor("Equation id (`S3.E1`) or number (`E5`)."),
      }),
      annotations: readOnly,
    },
    ({ paper: input, anchor: target }) =>
      run(
        tool(
          "equation",
          input,
          (ref) =>
            Effect.gen(function* () {
              const doc = yield* Edge.use((edge) => edge.paper(ref));
              yield* annotateVersion(doc.version);
              const block = findBlock(doc.content, target)?.block;
              if (block?.type !== "equation") {
                return yield* new ToolError({ detail: `No equation "${target}" in ${doc.idv}.` });
              }
              return { id: block.id, number: block.number ?? null, latex: block.latex };
            }),
          json,
        ),
      ),
  );

  server.registerTool(
    "search_paper",
    {
      title: "Search within a paper",
      description:
        "Finds the paragraphs of one paper that best match a query (case-insensitive term matching; paragraphs containing more of the terms, then more occurrences, rank first). Returns JSON `[{ anchor, sectionId, snippet }]`; pass `anchor` to `cite` for the full paragraph or `sectionId` to `read` for context. Not a semantic search: use distinctive words.",
      inputSchema: z.object({
        paper,
        query: z.string().min(1).describe("Words to look for, e.g. `label smoothing`."),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results. Default 5."),
      }),
      annotations: readOnly,
    },
    ({ paper: input, query, limit }) =>
      run(
        tool(
          "search_paper",
          input,
          (ref) =>
            Effect.gen(function* () {
              const doc = yield* Edge.use((edge) => edge.paper(ref));
              yield* annotateVersion(doc.version);
              const terms = [...new Set(query.toLowerCase().split(/\s+/u).filter(Boolean))];
              const hits = [];
              for (const { block, section } of walkDocument(doc.content)) {
                if (block.type !== "paragraph" || block.id === undefined) continue;
                const value = inlineText(block.content);
                const lower = value.toLowerCase();
                const counts = terms.map((term) => occurrences(lower, term));
                const matched = counts.filter((count) => count > 0).length;
                if (matched === 0) continue;
                const first = Math.min(
                  ...terms.map((term) => lower.indexOf(term)).filter((at) => at !== -1),
                );
                hits.push({
                  matched,
                  total: counts.reduce((a, b) => a + b, 0),
                  result: {
                    anchor: block.id,
                    sectionId: section ?? null,
                    snippet: snippet(value, first, terms[0]?.length ?? 0),
                  },
                });
              }
              return hits
                .toSorted((a, b) => b.matched - a.matched || b.total - a.total)
                .slice(0, limit ?? 5)
                .map(({ result }) => result);
            }),
          json,
        ),
      ),
  );

  server.registerTool(
    "search_papers",
    {
      title: "Papers by submission date",
      description:
        "Lists arXiv papers whose first version was submitted between `from` and `to` (UTC dates, inclusive), newest first, optionally in one category. Returns JSON `{ from, to, coverage, papers, cursor? }`: each paper has id, latest version, submission times, title, authors, abstract, categories and a `withdrawn` flag. Listings are complete from `coverage.from` onwards. Pass `cursor` back for the next page. Never builds papers; call `outline` on the ones worth reading.",
      inputSchema: z.object({
        from: date("First"),
        to: date("Last"),
        category: z.string().min(1).optional().describe("arXiv category, e.g. `cs.CL`."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Papers per page, 1–100. Default 25."),
        cursor: z.string().min(1).optional().describe("`cursor` from the previous page."),
      }),
      annotations: readOnly,
    },
    (query) =>
      run(
        handle(
          "search_papers",
          Edge.use((edge) => edge.papers(query)),
          ({ next, ...page }) => {
            const cursor = next && new URL(next, CANONICAL).searchParams.get("cursor");
            return json(cursor ? { ...page, cursor } : page);
          },
        ),
      ),
  );

  return server;
};
