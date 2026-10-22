import {
  FigureJson,
  FiguresJson,
  MetadataJson,
  Outline,
  PaperJson,
  PapersJson,
  Problem,
  ReferencesJson,
  SCHEMA_VERSION,
  toJsonSchema,
  type ErrorCode,
} from "@arxivv/schema";
import { Schema } from "effect";
import { ASYNC_RETRY_AFTER } from "./http/headers.ts";
import { DEFAULT_LIMIT, MAX_LIMIT } from "./http/papers.ts";
import { MAX_WAIT_SECONDS } from "./http/prefer.ts";
import { problem } from "./http/problems.ts";
import { ROUTES, type Param, type RouteDef } from "./http/routes.ts";

type Json =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

const DEFS = "#/$defs/";
const COMPONENTS = "#/components/schemas/";

const ref = (group: string, name: string) => ({ $ref: `#/components/${group}/${name}` });

const rewriteRefs = (value: unknown): Json => {
  if (Array.isArray(value)) return value.map(rewriteRefs);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        key === "$ref" && typeof v === "string" && v.startsWith(DEFS)
          ? `${COMPONENTS}${v.slice(DEFS.length)}`
          : rewriteRefs(v),
      ]),
    );
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return null;
};

/**
 * One JSON Schema document for every response body, so shared `$defs` get one consistent set of
 * names (separate `jsonSchemas.*` documents each allocate their own, e.g. `Arrays_`).
 */
const BODIES = Schema.Struct({
  paper: PaperJson,
  metadata: MetadataJson,
  outline: Outline,
  references: ReferencesJson,
  figures: FiguresJson,
  figure: FigureJson,
  papers: PapersJson,
  problem: Problem,
});

/** Component names: the `identifier` annotations of the body schemas. */
export const BODY_NAMES = {
  paper: "PaperJson",
  metadata: "MetadataJson",
  outline: "Outline",
  references: "ReferencesJson",
  figures: "FiguresJson",
  figure: "FigureJson",
  papers: "PapersJson",
  problem: "Problem",
} as const satisfies Record<keyof typeof BODIES.fields, string>;

const componentSchemas = (): Record<string, Json> =>
  Object.fromEntries(
    Object.entries(toJsonSchema(BODIES).$defs ?? {}).map(([name, schema]) => [
      name,
      rewriteRefs(schema),
    ]),
  );

const ERRORS: ReadonlyArray<readonly [ErrorCode, string, string]> = [
  ["invalid-id", "InvalidId", "Invalid paper ID"],
  ["invalid-query", "InvalidQuery", "Invalid query parameter"],
  ["not-found", "NotFound", "Paper, version or part not found"],
  ["no-html", "NoHtml", "arXiv has no HTML for this version"],
  ["rate-limited", "RateLimited", "Rate limit exceeded"],
  ["build-failed", "BuildFailed", "Tree build failed"],
  ["upstream", "Upstream", "arXiv (or another upstream) returned an error"],
];

const errorResponses = Object.fromEntries(
  ERRORS.map(([code, name, description]) => {
    const example = problem(code, description, "/1706.03762v7.md");
    return [
      name,
      {
        description,
        content: {
          "application/problem+json": { schema: ref("schemas", BODY_NAMES.problem), example },
        },
        ...(code === "rate-limited"
          ? { headers: { "Retry-After": ref("headers", "Retry-After") } }
          : {}),
      },
    ];
  }),
);

const parameters = {
  Idv: {
    name: "idv",
    in: "path",
    required: true,
    description:
      "arXiv ID, optionally with version (`1706.03762`, `1706.03762v7`). Old-style IDs keep their slash (`hep-th/9901001v1`). Unversioned resolves to the latest version.",
    schema: { type: "string" },
    examples: { latest: { value: "1706.03762" }, versioned: { value: "1706.03762v7" } },
  },
  SectionAnchor: {
    name: "anchor",
    in: "path",
    required: true,
    description: "Section id (`S3.SS2`), alias (`S3.2`) or slug (`attention`).",
    schema: { type: "string" },
    example: "S3.2",
  },
  FigureAnchor: {
    name: "anchor",
    in: "path",
    required: true,
    description: "Figure id (`S3.F1`) or number alias (`F2`).",
    schema: { type: "string" },
    example: "F1",
  },
  AssetPath: {
    name: "path",
    in: "path",
    required: true,
    description: "Asset path relative to the version's asset root, as in `Image.src`.",
    schema: { type: "string" },
    example: "Figures/ModalNet-21.png",
  },
  Prefer: {
    name: "Prefer",
    in: "header",
    required: false,
    description: `RFC 7240. \`wait=N\` waits up to N seconds (max ${MAX_WAIT_SECONDS}) for inferred fields; \`respond-async\` returns 202 + Location when the tree is not yet built.`,
    schema: { type: "string" },
    examples: { wait: { value: "wait=30" }, async: { value: "respond-async" } },
  },
  Wait: {
    name: "wait",
    in: "query",
    required: false,
    description: `Same as \`Prefer: wait=N\`. Capped at ${MAX_WAIT_SECONDS}.`,
    schema: { type: "integer", minimum: 0, maximum: MAX_WAIT_SECONDS },
  },
  Async: {
    name: "async",
    in: "query",
    required: false,
    description: "Same as `Prefer: respond-async`. Presence is enough (`?async`).",
    allowEmptyValue: true,
    schema: { type: "boolean" },
  },
};

const header = (description: string, schema: Json, example: Json) => ({
  description,
  schema,
  example,
});

const headers = {
  "X-Arxivv-Schema": header("Major schema version.", { type: "integer" }, SCHEMA_VERSION),
  "X-Arxivv-Version": header("arXiv version served.", { type: "integer" }, 7),
  "X-Arxivv-Quality": header("Conversion quality score, 0 to 1.", { type: "number" }, 0.97),
  "X-Arxivv-Source": header(
    "Tree source.",
    { type: "string", enum: ["arxiv-html", "latexml-oxide"] },
    "arxiv-html",
  ),
  Link: header(
    "Canonical versioned URL, on unversioned requests only.",
    { type: "string" },
    '</1706.03762v7.md>; rel="canonical"',
  ),
  "Cache-Control": header(
    "`public, max-age=31536000, immutable` for versioned URLs; `public, max-age=3600, stale-while-revalidate=86400` for unversioned URLs (assets included); `public, max-age=30` only on `.json`, `outline.json` and `metadata.json` while inferred fields are pending or failed (and on `metadata.json` before the tree is built); `no-store` when a preference was applied.",
    { type: "string" },
    "public, max-age=31536000, immutable",
  ),
  "Cache-Tag": header(
    "`paper:{id}` on unversioned responses.",
    { type: "string" },
    "paper:1706.03762",
  ),
  Vary: header("Always `Prefer`.", { type: "string" }, "Prefer"),
  "Preference-Applied": header("The applied `Prefer` value(s).", { type: "string" }, "wait=30"),
  "Retry-After": header(
    "Seconds until pending inferred fields are likely ready.",
    { type: "integer" },
    10,
  ),
};

const PARAM_REFS: Record<Param, string> = {
  section: "SectionAnchor",
  figure: "FigureAnchor",
  asset: "AssetPath",
};

const operation = (def: RouteDef) => {
  const content =
    def.schema !== undefined
      ? { schema: ref("schemas", BODY_NAMES[def.schema]) }
      : def.param === "asset"
        ? { schema: { type: "string", format: "binary" } }
        : { schema: { type: "string" } };
  const okHeaders =
    def.param === "asset"
      ? ["X-Arxivv-Schema", "X-Arxivv-Version", "Cache-Control", "Cache-Tag"]
      : [
          "X-Arxivv-Schema",
          "X-Arxivv-Version",
          "X-Arxivv-Quality",
          "X-Arxivv-Source",
          "Link",
          "Cache-Control",
          "Cache-Tag",
          "Vary",
          ...(def.wait ? ["Preference-Applied"] : []),
          ...(def.inferred ? ["Retry-After"] : []),
        ];
  return {
    operationId: def.operationId,
    tags: [def.tag],
    summary: def.summary,
    description: def.description,
    parameters: [
      ref("parameters", "Idv"),
      ...(def.param === undefined ? [] : [ref("parameters", PARAM_REFS[def.param])]),
      ...(def.builds ? [ref("parameters", "Prefer"), ref("parameters", "Async")] : []),
      ...(def.wait ? [ref("parameters", "Wait")] : []),
    ],
    responses: {
      "200": {
        description: "OK",
        headers: Object.fromEntries(okHeaders.map((name) => [name, ref("headers", name)])),
        content: {
          [def.param === "asset" ? "*/*" : (def.contentType.split(";")[0] ?? def.contentType)]:
            content,
        },
      },
      ...(def.builds ? { "202": ref("responses", "Accepted") } : {}),
      "400": ref("responses", "InvalidId"),
      "404": ref("responses", "NotFound"),
      ...(def.builds ? { "422": ref("responses", "NoHtml") } : {}),
      "429": ref("responses", "RateLimited"),
      ...(def.builds ? { "500": ref("responses", "BuildFailed") } : {}),
      "502": ref("responses", "Upstream"),
    },
  };
};

const query = (name: string, description: string, schema: Json, required = false) => ({
  name,
  in: "query",
  required,
  description,
  schema,
});

const listPapers = {
  operationId: "listPapers",
  tags: ["Discovery"],
  summary: "Papers by submission date",
  description:
    "arXiv metadata and abstracts for papers whose v1 was submitted between `from` and `to` (UTC, inclusive), newest first. Served from the daily OAI-PMH harvest; never builds papers. `coverage.from` is the first date the listing is complete for.",
  parameters: [
    query(
      "from",
      "First v1 submission date, `YYYY-MM-DD` (UTC).",
      { type: "string", format: "date" },
      true,
    ),
    query(
      "to",
      "Last v1 submission date, `YYYY-MM-DD` (UTC), inclusive.",
      { type: "string", format: "date" },
      true,
    ),
    query("category", "Only papers listed in this arXiv category, e.g. `cs.CL`.", {
      type: "string",
    }),
    query("limit", `Papers per page. Default ${DEFAULT_LIMIT}.`, {
      type: "integer",
      minimum: 1,
      maximum: MAX_LIMIT,
    }),
    query("cursor", "Opaque cursor from a previous page's `next`.", { type: "string" }),
  ],
  responses: {
    "200": {
      description: "OK",
      headers: {
        "X-Arxivv-Schema": ref("headers", "X-Arxivv-Schema"),
        "Cache-Control": header(
          "`public, max-age=600`.",
          { type: "string" },
          "public, max-age=600",
        ),
      },
      content: { "application/json": { schema: ref("schemas", BODY_NAMES.papers) } },
    },
    "400": ref("responses", "InvalidQuery"),
    "429": ref("responses", "RateLimited"),
    "502": ref("responses", "Upstream"),
  },
};

/** OpenAPI 3.1 document for our formats, generated from `ROUTES` and the schema package. */
export const openApiDocument = (version: string) => ({
  openapi: "3.1.0",
  info: {
    title: "arXivv API",
    version,
    description:
      "Every arXiv paper as Markdown, JSON and plain text, plus its parts by anchor. One rule: `/<paper>.<format>`. Any other path is proxied to arXiv unchanged (drop-in API). Generated from `apps/edge`.",
  },
  servers: [{ url: "https://arxivv.org" }],
  tags: [
    { name: "Papers", description: "Whole-paper renderings: `/{idv}.{md,json,txt}`." },
    { name: "Parts", description: "Parts of a paper under `/{idv}/`." },
    { name: "Discovery", description: "Find papers: `/papers.json`." },
  ],
  paths: {
    ...Object.fromEntries(ROUTES.map((def) => [def.path, { get: operation(def) }])),
    "/papers.json": { get: listPapers },
  },
  components: {
    parameters,
    headers,
    responses: {
      Accepted: {
        description:
          "Accepted (`Prefer: respond-async` or `?async`, tree not yet built). Poll `Location` (the requested URL).",
        headers: {
          Location: { description: "URL to poll.", schema: { type: "string" } },
          "Retry-After": header(
            "Seconds until the async build is likely ready.",
            { type: "integer" },
            Number(ASYNC_RETRY_AFTER),
          ),
          "Preference-Applied": ref("headers", "Preference-Applied"),
        },
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["status", "location"],
              properties: {
                status: { type: "string", enum: ["building"] },
                location: { type: "string" },
              },
            },
          },
        },
      },
      ...errorResponses,
    },
    schemas: componentSchemas(),
  },
});
