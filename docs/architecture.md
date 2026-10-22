# Architecture

The build contract for arXivv v1. Decisions and rationale live in
[decisions.md](decisions.md); this document is the "what", precisely enough to
implement each package independently.

## 1. Monorepo

```
apps/edge        Hono Worker: drop-in arXiv routes, our formats, /papers.json, Durable Objects, OAI harvest crons
apps/pipeline    Queue consumer + cron Worker: enrichment, asset mirror, OAI harvest
apps/mcp         MCP server Worker (stateless), calls edge over a service binding
apps/docs        Blume docs site -> docs.arxivv.org
packages/schema  Effect Schema: ids, tree, metadata, inferred, outline, API, queue messages
packages/tree    LaTeXML HTML -> tree builder; tree -> markdown/text/outline renderers; anchors; quality
packages/arxiv   Rate-limited arXiv client (HTML, assets, OAI-PMH) + id parsing helpers
packages/db      Drizzle schema, migrations, Effect `Db` service
packages/infra   alchemy.run.ts (stack), exports `InferEnv` types for the apps
```

Workspace packages are `@arxivv/<name>`. Apps are `arxivv-<name>` (private).
All code is TypeScript, ESM, Effect v4 (see decision 47 and
`node_modules/effect/AGENTS.md`). Every package has `src/`, `test/`,
`tsconfig.json` extending the root `tsconfig.base.json`, and scripts
`typecheck` and `test`.

## 2. Identifiers

- `PaperId`: new style `^\d{4}\.\d{4,5}$` (e.g. `1706.03762`) or old style
  `^[a-z-]+(\.[A-Z]{2})?/\d{7}$` (e.g. `hep-th/9901001`, `math.AG/0601001`).
- `Version`: positive integer. `Idv` is `${PaperId}v${Version}` (`1706.03762v7`).
- A request may name a paper without a version; the edge resolves it to the
  latest known version (decision 24).
- URL forms: `/1706.03762.md`, `/1706.03762v7.json`, `/hep-th/9901001.md`,
  `/1706.03762/sections/S3.2.md`, `/hep-th/9901001v1/outline.json`.

`packages/schema` exports `PaperId`, `Version`, `Idv` schemas and
`parsePaperRef(input): { id, version? }` helpers (pure, no Effect).

## 3. Document tree (schema major version 1)

All node ids are LaTeXML ids verbatim (`S3`, `S3.SS2`, `S3.SS2.p3`, `S3.E1`,
`S3.F1`, `S3.T1`, `bib.bib12`, `footnote3`, `A1` for appendices). Short aliases
are resolved, never stored: `S3.2` ⇔ `S3.SS2`, `S3.2.1` ⇔ `S3.SS2.SSS1`,
`F2`/`T1`/`E5` ⇔ the figure/table/equation whose `number` is 2/1/5, and a slug
(`introduction`) ⇔ the first section whose slugified title matches.

```ts
// Inline content
type Inline =
  | { type: "text"; text: string }
  | {
      type: "span";
      style: ReadonlyArray<"emph" | "strong" | "code" | "sub" | "sup" | "smallcaps" | "underline">;
      content: Inline[];
    }
  | { type: "math"; id?: string; latex: string } // inline math, from alttext
  | { type: "cite"; targets: string[]; content: Inline[] } // targets: bib ids; content: rendered text e.g. "[12]"
  | { type: "ref"; target: string; content: Inline[] } // cross-reference to any node id
  | { type: "link"; href: string; content: Inline[] }
  | { type: "footnoteRef"; target: string } // footnote id; body lives in Document.footnotes
  | { type: "break" };

// Block content
type Block =
  | {
      type: "section";
      id: string;
      level: 1 | 2 | 3 | 4;
      number?: string;
      title: Inline[];
      children: Block[];
    }
  | { type: "paragraph"; id?: string; content: Inline[] }
  | { type: "equation"; id: string; number?: string; latex: string } // display math; equationgroups flatten to one node per equation
  | {
      type: "figure";
      id: string;
      number?: string;
      caption: Inline[];
      images: Image[];
      children?: Block[];
    } // children: subfigures
  | { type: "table"; id: string; number?: string; caption: Inline[]; rows: Cell[][] }
  | { type: "list"; ordered: boolean; items: Block[][] }
  | {
      type: "theorem";
      id: string;
      kind: string;
      number?: string;
      title?: Inline[];
      children: Block[];
    } // kind: theorem|lemma|proof|definition|...
  | { type: "code"; language?: string; text: string }
  | { type: "quote"; children: Block[] }
  | { type: "raw"; markdown: string }; // unrecognised element, converted best-effort (decision 20)

type Image = { src: string; alt?: string }; // src: path relative to the version's asset root, e.g. "Figures/ModalNet-21.png"
type Cell = { content: Inline[]; header: boolean; colspan?: number; rowspan?: number };

type Author = { name: string; affiliations?: string[]; email?: string };
type Reference = {
  id: string;
  number?: string;
  text: string;
  content: Inline[];
  arxivId?: string;
  doi?: string;
  url?: string;
};
type Footnote = { id: string; number?: string; content: Block[] };

type Document = {
  title: Inline[];
  authors: Author[];
  abstract: Block[];
  body: Block[]; // top-level sections (level 1) and any front-matter blocks
  appendices: Block[];
  bibliography: Reference[];
  footnotes: Footnote[];
};
```

Rules for the builder (`packages/tree`):

- Input: arXiv LaTeXML HTML (string). Parser: `htmlparser2` + `domhandler`.
- Drop arXiv chrome (`ltx_page_navbar`, `ltx_page_logo`, report-issue UI,
  scripts, styles, the reading-mode links). Content is under `.ltx_document`.
- `ltx_section`/`ltx_subsection`/`ltx_subsubsection`/`ltx_paragraph` → section
  levels 1–4. `ltx_appendix` → sections under `appendices`. Section `number`
  comes from `ltx_tag` text in the title (strip it from `title`).
- `ltx_para > ltx_p` → paragraph (id from the `ltx_p` or the `ltx_para`).
- `<math>` → `alttext` is the LaTeX. Inline `<math>` inside text → `math`
  inline; `ltx_equation`/`ltx_equationgroup` → `equation` block(s), `number`
  from `ltx_tag`.
- `ltx_figure` → figure; `ltx_graphics` `src` → `Image.src` with the leading
  `{idv}/` stripped. Nested `ltx_figure` → `children`.
- `ltx_table` + `ltx_tabular` → table; `ltx_th` or `ltx_thead` cells are headers.
- `ltx_cite` → `cite`, targets from `href="#bib.bibN"`. `ltx_ref` → `ref`.
  `ltx_note` (footnote) → `footnoteRef` + an entry in `footnotes`.
- `ltx_bibitem` → Reference. `text` is the plain text of the `ltx_bibblock`s.
  Extract `arxivId` (`arXiv:1234.5678`, `abs/1234.5678`), `doi` (`10.xxxx/...`)
  and the first `http` URL when present.
- `ltx_theorem` → theorem; `kind` from the class `ltx_theorem_<kind>`.
- `ltx_listing`/`ltx_verbatim` → code. `ltx_quote` → quote. `ltx_itemize` /
  `ltx_enumerate` → list.
- Anything else inside the body that is not whitespace → `raw` with a
  best-effort markdown conversion of its inner content (headings, bold, links;
  no external dependency required).
- `ltx_ERROR` spans are counted, then dropped from content.
- The builder returns `{ document, stats }` where `stats` has the counts the
  quality score needs.

Quality (`packages/tree`, decision 27): `score ∈ [0,1]` from
`{ errors, sections, paragraphs, mathNodes, mathWithoutLatex, cites, unresolvedCites, figures, figuresWithoutImages }`.
Start: `1 - min(1, 0.02·errors) - (sections === 0 ? 0.6 : 0) - 0.3·(mathWithoutLatex/max(1,mathNodes)) - 0.1·(unresolvedCites/max(1,cites)) - 0.1·(figuresWithoutImages/max(1,figures))`, clamped. A page that is only an `\includepdf` shell (no paragraphs) scores 0.

Renderers (`packages/tree`):

- `renderMarkdown(paper, opts)`: YAML front matter (`arxiv`, `version`,
  `title`, `authors`, `date`, `categories`, `license`, `url`), `# Title`,
  `## Abstract`, body with `## 3.2 Title {#S3.SS2}` headings (level offset so
  sections are `##`), inline math `$...$`, display `$$...$$` followed by
  `(number)` on the same line when numbered, citations as `[12]` (text as
  given), refs as `[text](#id)`, figures as `![caption](assets/Figures/x.png)`
  - `*Figure 2: caption*`, tables as GFM tables (inline content flattened, `|`
    escaped), footnotes as `[^footnote3]` with definitions at the end,
    bibliography as a numbered list under `## References`.
- `renderSection(document, id)`: markdown for one section subtree (heading included).
- `renderText(document)`: markdown with formatting stripped (headings as plain lines, math kept as LaTeX).
- `renderOutline(...)`: see §6.
- `countTokens(text)`: `Math.ceil(text.length / 4)` (decision 45). Per-section
  token counts are computed from `renderSection`.

## 4. Storage (R2, decision 21)

Bucket `papers`. Keys per version, `papers/{id}/v{n}/`:

| Key                      | Content                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| `raw/html/index.html`    | arXiv HTML as fetched                                                           |
| `raw/html/assets/{path}` | figure images etc. (mirrored async by the pipeline)                             |
| `raw/oai.xml`            | arXivRaw GetRecord response (whole paper, all versions; written on first build) |
| `tree.json`              | `StoredTree` (below)                                                            |
| `inferred.json`          | `Inferred` (below)                                                              |

For old-style ids the `{id}` segment keeps the slash: `papers/hep-th/9901001/v1/...`.

```ts
type StoredTree = {
  schema: 1;
  idv: string;
  builder: string; // @arxivv/tree version
  source: "arxiv-html" | "latexml-oxide";
  builtAt: string; // ISO
  quality: { score: number; stats: QualityStats };
  document: Document;
};

type Inferred =
  | { status: "pending"; queuedAt: string }
  | { status: "failed"; error: string; failedAt: string }
  | {
      status: "ready";
      models: Array<{ model: string; fields: string[] }>;
      promptVersion: string;
      generatedAt: string;
      fields: InferredFields;
    };
// models: which model produced which InferredFields keys, e.g. [{ model: "claude-haiku-4-5", fields: ["tldr", ...] }, { model: "claude-sonnet-5-5", fields: ["results"] }]

type InferredFields = {
  tldr: string;
  contributions: string[];
  paperType: "method" | "benchmark" | "survey" | "theory" | "position" | "dataset" | "other";
  entities: {
    tasks: string[];
    methods: string[];
    datasets: string[];
    metrics: string[];
    models: string[];
  };
  results: Array<{
    benchmark: string;
    metric: string;
    value: string;
    baseline?: string;
    note?: string;
  }>;
  artifacts: Array<{
    kind: "code" | "data" | "model" | "project" | "other";
    url: string;
    note?: string;
  }>;
};
```

## 5. Database (Neon via Hyperdrive, decision 42)

```sql
papers (
  id text primary key,                 -- PaperId
  latest_version int not null,
  title text not null, authors text not null, abstract text not null,
  categories text[] not null, primary_category text not null,
  license text, doi text, journal_ref text, comments text, report_no text, submitter text,
  harvested_at timestamptz not null, updated_at timestamptz not null
)
paper_versions (
  id text not null references papers(id), version int not null, primary key (id, version),
  submitted_at timestamptz not null, source_type text, size text,  -- index on submitted_at where version = 1
  tree_status text not null default 'none',      -- none | building | ready | failed
  tree_built_at timestamptz, tree_builder text, tree_source text, quality real,
  inferred_status text not null default 'none',  -- none | pending | ready | failed
  inferred_at timestamptz, inferred_model text, inferred_prompt text
)
harvest_runs (
  id serial primary key, from_date date not null, until_date date not null,
  records int not null default 0, status text not null, started_at timestamptz not null,
  finished_at timestamptz, error text
)
```

`packages/db` exports the Drizzle schema, a `Db` Effect service
(`Context.Service`) with typed query methods (`getPaper`, `upsertFromOai`,
`upsertManyFromOai`, `listPapers`, `markTreeStatus`, `markInferredStatus`, `recordHarvestRun`,
`completedHarvestDays`, …), and a layer that
takes the Hyperdrive connection string from `Config`. One `pg.Client` per
request/invocation, created inside a scope.

## 6. Public JSON (`/{idv}.json`, schema 1)

```ts
type PaperJson = {
  schema: 1;
  id: string;
  version: number;
  latestVersion: number;
  idv: string;
  urls: {
    arxiv: { abs: string; pdf: string; html: string };
    arxivv: { json: string; md: string; txt: string; outline: string };
  };
  metadata: {
    // from arXivRaw
    title: string;
    authors: string;
    abstract: string;
    categories: string[];
    primaryCategory: string;
    license?: string;
    doi?: string;
    journalRef?: string;
    comments?: string;
    reportNo?: string;
    versions: Array<{ version: number; submittedAt: string; sourceType?: string }>;
  };
  build: {
    source: string;
    builder: string;
    builtAt: string;
    quality: { score: number; stats: QualityStats };
  };
  tokens: { approx: number; method: "chars/4" };
  content: Document;
  inferred: Inferred;
};

// `/{idv}/metadata.json`: never builds, ignores `Prefer`.
type MetadataJson = {
  schema: 1;
  id: string;
  version: number;
  latestVersion: number;
  idv: string;
  urls: PaperJson["urls"];
  metadata: PaperJson["metadata"];
  build?: PaperJson["build"]; // only when R2 tree.json exists
  inferred?: Inferred; // only when R2 tree.json exists (pending until inferred.json is ready)
};

type Outline = {
  schema: 1;
  id: string;
  version: number;
  idv: string;
  title: string;
  authors: string[];
  primaryCategory: string;
  submittedAt: string;
  inferred: {
    status: Inferred["status"];
    tldr?: string;
    contributions?: string[];
    paperType?: string;
  };
  tokens: { approx: number; method: "chars/4" };
  abstract: string;
  sections: OutlineSection[]; // { id, alias, number?, title, tokens, children }
  figures: Array<{ id: string; number?: string; caption: string }>;
  tables: Array<{ id: string; number?: string; caption: string }>;
  equations: number;
  references: number;
};
```

`/{idv}/references.json` → `{ schema, idv, references: Reference[] }`.
`/{idv}/figures.json` → `{ schema, idv, figures: FigureJson[], tables: TableJson[] }` where
`FigureJson = { id, number?, caption: string, images: [{ url, alt? }], referencedBy: string[] }` (ids of paragraphs that `ref` it) and
`TableJson = { id, number?, caption: string, rows: Cell[][], referencedBy: string[] }`.
`/{idv}/figures/{F2|S3.F1}.json` → one `FigureJson`.
`/{idv}/sections/{anchor|alias|slug}.md` → markdown of that section.
`/{idv}/outline.json` → `Outline`.

```ts
// `/papers.json?from=YYYY-MM-DD&to=YYYY-MM-DD[&category=cs.CL][&limit=25][&cursor=…]` (decision 55).
// Reads Postgres only; never builds. Filters on the v1 submitted_at, UTC, `to` inclusive.
// Newest first, keyset-paged on (v1 submitted_at, id); limit 1–100, default 25.
// Cache-Control: public, max-age=600. Bad parameters → 400 `invalid-query`.
type PapersJson = {
  schema: 1;
  from: string;
  to: string;
  category?: string;
  coverage: { from: string }; // COVERAGE_FROM in apps/edge/src/harvest.ts
  papers: Array<{
    id: string;
    version: number; // latest
    submittedAt: string; // v1
    updatedAt: string; // latest version
    title: string;
    authors: string;
    abstract: string;
    categories: string[];
    primaryCategory: string;
    license?: string;
    doi?: string;
    journalRef?: string;
    comments?: string;
    withdrawn: boolean; // latest version has source flag `I` or size `0kb`
  }>;
  next?: string; // path of the next page
};
```

Response headers on every arXivv response: `X-Arxivv-Schema: 1`,
`X-Arxivv-Version: 7`, `X-Arxivv-Quality: 0.97`, `X-Arxivv-Source: arxiv-html`,
`Link: </1706.03762v7.md>; rel="canonical"` on unversioned requests.
Errors: `application/problem+json` (RFC 9457) with `type`
`https://arxivv.org/errors/{code}`. Codes and statuses: `invalid-id` 400,
`invalid-query` 400, `not-found` 404, `no-html` 422 (arXiv has no HTML for this version),
`rate-limited` 429, `build-failed` 500, `upstream` 502 (arXiv error).
A 202 (async) response's `Location` is the requested URL itself, with `Retry-After`.

## 7. Request flow (edge)

```
GET /1706.03762.md
  parse ref → { id, version? }
  version? ?? Db.latestVersion(id) ?? (Arxiv.oaiGetRecord(id) → Db.upsert → latest)
  tree ← R2 tree.json
        ?? PaperBuilder DO (idv).build()      // coalesces concurrent builds
             Arxiv.fetchHtml(idv) via ArxivGate → R2 raw/html/index.html
             buildTree → quality → R2 tree.json; Db.markTreeStatus(ready)
             Queue.send({ type: "mirror-assets", idv }), Queue.send({ type: "enrich", idv })
             R2 inferred.json ← { status: "pending" }
  inferred ← R2 inferred.json (pending until the pipeline writes ready)
  Prefer: wait=N → poll inferred.json up to min(N, 60) s
  Prefer: respond-async → 202 + Location when tree not yet built
  render → headers (§6) → Cache-Control (decision 43)
```

`GET /{ref}/metadata.json` stops after the resolve step: it reads R2 `tree.json`
and `inferred.json` if they exist but never calls the `PaperBuilder` DO, and
ignores `Prefer`. `Cache-Control` is `public, max-age=30` until the tree is built
and inferred is `ready`, then the URL rule (decision 43).

Drop-in routes: any path not matching our formats is proxied to the
corresponding arXiv host (`arxivv.org`→`arxiv.org`, `export.`→`export.`,
`oaipmh.`→`oaipmh.`, `rss.`→`rss.`), request and response passed through
unchanged apart from `Host`. Proxied requests also go through `ArxivGate`.

Rate limit: Cloudflare `RateLimit` binding, 60/min per client IP, on every
route; exceeded → 429 problem+json with `Retry-After`.

## 8. Pipeline

Queue `jobs`, messages (schema in `packages/schema`):

```ts
type Job =
  | { type: "mirror-assets"; idv: string } // fetch each Image.src via ArxivGate → R2 raw/html/assets/
  | { type: "enrich"; idv: string } // Claude → inferred.json; Db.markInferredStatus
  | { type: "rebuild"; idv: string }; // rebuild tree from stored raw HTML (builder upgrades)
```

Consumer: batch size 5, max concurrency 4, retries 3, DLQ `jobs-dlq`.

Enrichment: Anthropic SDK (decision 12). Input is `renderMarkdown` output
(truncated to a configured token budget). Two calls: Haiku 4.5 for `tldr`,
`contributions`, `paperType`, `entities`, `artifacts`; Sonnet 5.5 for `results`.
Structured outputs with JSON Schema generated from the `InferredFields` Effect
Schema. Prompt versions are constants (`promptVersion: "2026-10-14.1"`).

Crons run in the **edge** Worker so cache purges stay local (decision 55). Each
harvests whole UTC datestamp days: OAI-PMH `ListRecords` with
`metadataPrefix=arXivRaw`, `from=until=<day>`, one `harvest_runs` row per day;
bulk-upsert each page into `papers`/`paper_versions` (`upsertManyFromOai`, one
transaction per 500 records); when a known paper gains a version, purge
`Cache-Tag: paper:{id}` (Workers Cache purge API) and leave the new version to
be built on demand.

One day per invocation, so each run stays within the per-invocation CPU and
subrequest limits.

- `0 4 * * *`: today, which holds last night's announcement (OAI-PMH carries it
  from ~22:30 US Eastern).
- `5 * * * *`: backfill. Harvest the newest `BACKFILL_DAYS` (5) days in
  `[COVERAGE_FROM, yesterday]` without an `ok` run that started after the day
  ended, one after another; no-op when none remain (decision 56).
  This completes yesterday at 00:05, repairs failed days, then walks back to
  `COVERAGE_FROM`.

## 9. MCP (`apps/mcp`, decision 13)

`@modelcontextprotocol/server` 2.x, `createMcpHandler`, stateless, served at
`mcp.arxivv.org/mcp`; the edge proxies `arxivv.org/mcp*` to it over HTTP
(`MCP_URL` binding; decision 48). Tools:

| Tool            | Input                                      | Output                                                                                            |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `outline`       | `{ paper, wait? }`                         | `Outline` as JSON text                                                                            |
| `read`          | `{ paper, anchor, maxTokens? }`            | section markdown (truncated with a note when over budget)                                         |
| `cite`          | `{ paper, anchor }`                        | `{ text, url, anchor }` exact paragraph/section text, its section URL and the resolved id         |
| `references`    | `{ paper, id? }`                           | all references or one, with resolved arXiv ids/DOIs                                               |
| `figure`        | `{ paper, anchor }`                        | `FigureJson`                                                                                      |
| `equation`      | `{ paper, anchor }`                        | `{ id, number, latex }`                                                                           |
| `search_paper`  | `{ paper, query, limit? }`                 | top matching paragraphs `{ anchor, snippet }` (case-insensitive substring/term scoring; no index) |
| `search_papers` | `{ from, to, category?, limit?, cursor? }` | `PapersJson` from `/papers.json`, with `cursor` in place of `next`                                |

Each tool fetches `/{idv}.json` or the narrower endpoint from the edge over
the `EDGE` service binding.

## 10. Infra (`packages/infra`, Alchemy)

Stack `arxivv`, stages `dev` and `prod`. Resources: Zone (adopt `arxivv.org`),
R2 `papers`, Queue `jobs` + `jobs-dlq`, Neon project (region `aws-eu-west-2`
unless told otherwise) with `migrations` from `packages/db/drizzle`, Hyperdrive
(Neon direct origin), RateLimit, Durable Objects `PaperBuilder` and
`ArxivGate` (in edge), Workers `edge` (domains `arxivv.org`, `export.`,
`oaipmh.`, `rss.`; Workers Cache on; observability on), `pipeline` (queue
consumer + cron), `mcp` (service binding to edge), StaticSite `docs`
(`docs.arxivv.org`). Secrets via `Infisical.Secrets` (project `arxivv`,
environment = stage). Runtime config bound to Workers: `ANTHROPIC_API_KEY`,
`AXIOM_TOKEN`, `AXIOM_DATASET`, `STAGE`, `ARXIVV_VERSION`, `ARXIV_CONTACT`
(`x@jxd.dev`), `RATE_LIMIT_PER_MINUTE` (60), `ARXIV_GATE_RPS` (1),
`ARXIV_GATE_BURST` (4).

Env types for the apps come from `Cloudflare.InferEnv<typeof Edge>` etc.,
exported from `packages/infra`.

## 11. Observability

Effect `OtlpTracer` + `OtlpLogger` to Axiom (`https://api.axiom.co/v1/traces`,
`/v1/logs`, header `X-Axiom-Dataset`), resource attributes `service.name`
(`arxivv-edge` | `arxivv-pipeline` | `arxivv-mcp`), `stage`, `version`. Flush
in `waitUntil`. Span attributes: `arxiv.id`, `arxiv.version`, `arxivv.format`,
`arxivv.source`, `arxivv.quality`, `arxivv.cache` and, for enrichment,
`claude.model`, `claude.input_tokens`, `claude.output_tokens`,
`claude.cache_read_tokens`. Request logs include client IP and User-Agent
(decision 25).

## 12. CI/CD

- `ci.yml` on pull requests: `mise install`, `bun install --frozen-lockfile`,
  `bun run lint`, `bun run format:check`, `bun run typecheck`, `bun run test`.
- `deploy.yml` on push to `main`: the same checks, then
  `bun alchemy deploy --stage prod --yes` in the `production` GitHub environment
  with `id-token: write`, `INFISICAL_IDENTITY_ID` from repo variables,
  `INFISICAL_OIDC_AUDIENCE=https://github.com/jamiedavenport`, `CI=true`,
  `concurrency: deploy-prod`.
