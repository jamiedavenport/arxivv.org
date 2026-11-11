# Decisions

Technical decisions for arXivv. Newest at the bottom. Change a decision by
adding a new entry that supersedes it.

| #   | Date       | Decision                                           | Status            |
| --- | ---------- | -------------------------------------------------- | ----------------- |
| 1   | 2026-10-14 | Drop-in API + own formats                          | Accepted          |
| 2   | 2026-10-14 | Cloudflare                                         | Accepted          |
| 3   | 2026-10-14 | R2 as artifact store                               | Accepted          |
| 4   | 2026-10-14 | Postgres via Hyperdrive                            | Accepted          |
| 5   | 2026-10-14 | TypeScript first                                   | Accepted          |
| 6   | 2026-10-14 | One pipeline, many triggers                        | Accepted          |
| 7   | 2026-10-14 | On-demand prototype                                | Superseded by 22  |
| 8   | 2026-10-14 | Claude for inferred metadata                       | Accepted          |
| 9   | 2026-10-14 | Monorepo toolchain                                 | Accepted          |
| 10  | 2026-10-14 | Effect + Alchemy + Axiom                           | Accepted          |
| 11  | 2026-10-14 | Hono + Drizzle                                     | Accepted          |
| 12  | 2026-10-14 | Anthropic SDK, no AI framework                     | Accepted          |
| 13  | 2026-10-14 | Stateless MCP server                               | Accepted          |
| 14  | 2026-10-14 | Document tree as canonical format                  | Accepted          |
| 15  | 2026-10-14 | Overview in one call                               | Accepted          |
| 16  | 2026-10-14 | Figures for every model                            | Accepted          |
| 17  | 2026-10-14 | Effect v4                                          | Accepted          |
| 18  | 2026-10-14 | Neon Postgres                                      | Accepted          |
| 19  | 2026-10-14 | Docs site via Blume                                | Accepted          |
| 20  | 2026-10-14 | Tree sources and converters                        | Accepted          |
| 21  | 2026-10-14 | Storage layers                                     | Accepted          |
| 22  | 2026-10-14 | Production, on-demand                              | Accepted          |
| 23  | 2026-10-14 | JSON compatibility                                 | Amended by 36     |
| 24  | 2026-10-14 | Version semantics                                  | Amended by 55     |
| 25  | 2026-10-14 | Open access, ready to limit                        | Amended by 34, 36 |
| 26  | 2026-10-14 | First-request behaviour                            | Accepted          |
| 27  | 2026-10-14 | Quality score                                      | Accepted          |
| 28  | 2026-10-14 | API contract                                       | Accepted          |
| 29  | 2026-10-14 | Environments and CI/CD                             | Amended by 35     |
| 30  | 2026-10-14 | Testing                                            | Accepted          |
| 31  | 2026-10-14 | Service targets and alerting                       | Amended by 34     |
| 32  | 2026-10-14 | Monorepo layout                                    | Accepted          |
| 33  | 2026-10-14 | Secrets in Infisical                               | Amended by 35     |
| 34  | 2026-10-14 | No Claude spending cap                             | Accepted          |
| 35  | 2026-10-14 | Local + production only                            | Accepted          |
| 36  | 2026-10-14 | Launch limits                                      | Accepted          |
| 37  | 2026-10-14 | Single Axiom dataset                               | Accepted          |
| 38  | 2026-10-14 | arXiv client identity                              | Accepted          |
| 39  | 2026-10-14 | v1 sources: arXiv HTML only                        | Accepted          |
| 40  | 2026-10-14 | latexml-oxide for the fallback                     | Accepted          |
| 41  | 2026-10-14 | Toolchain versions (amends 9)                      | Accepted          |
| 42  | 2026-10-14 | Drizzle + pg, Effect wrapper                       | Accepted          |
| 43  | 2026-10-14 | Workers Cache for responses                        | Accepted          |
| 44  | 2026-10-14 | Coalescing and arXiv gate via Durable Objects      | Accepted          |
| 45  | 2026-10-14 | Approximate token counts                           | Accepted          |
| 46  | 2026-10-14 | Alchemy state and auth                             | Accepted          |
| 47  | 2026-10-14 | Effect v4 conventions                              | Accepted          |
| 48  | 2026-10-14 | MCP on its own host                                | Accepted          |
| 49  | 2026-10-14 | Flat migrations directory                          | Accepted          |
| 50  | 2026-10-14 | Hyperdrive query cache off                         | Accepted          |
| 51  | 2026-10-14 | Production launch notes                            | Accepted          |
| 52  | 2026-10-15 | Root page and independence notice                  | Amended by 57     |
| 53  | 2026-10-15 | Response cache resets on deploy                    | Accepted          |
| 54  | 2026-10-20 | Host-dependent responses stay out of Workers Cache | Accepted          |
| 55  | 2026-10-22 | Papers by date, from a harvested window            | Amended by 56     |
| 56  | 2026-10-22 | Backfill five days per run                         | Accepted          |
| 57  | 2026-11-11 | Root redirects to the docs                         | Accepted          |
| 58  | 2026-11-11 | OpenPanel analytics on the docs site               | Accepted          |
| 59  | 2026-11-11 | Manual deploys                                     | Accepted          |

## 1. Drop-in API + own formats

- Every arXiv path, parameter and response works unchanged on `arxivv.org`,
  `export.arxivv.org`, `oaipmh.arxivv.org` and `rss.arxivv.org`.
- Our formats follow one rule: `/<paper>.<format>` (`md`, `json`, `txt`).

**Why:** zero-effort adoption for existing arXiv clients; one memorable rule for ours.

## 2. Cloudflare

Host everything on Cloudflare: Workers, R2, Queues, Hyperdrive, Containers.

**Why:** edge latency for a read-heavy API, no egress fees on R2 for bulk dumps.

## 3. R2 as artifact store

- Per-paper artifacts live in R2, keyed by ID and version. Layout in decision 21.
- `/<paper>.<format>` is a single R2 read of the tree, rendered at the edge and
  cached. No database.
- Mirror arXiv PDF, source and HTML into R2 instead of proxying arXiv.

**Why:** keeps the edge I/O-bound. Proxying would inherit arXiv's rate limits,
the biggest scaling risk.

## 4. Postgres via Hyperdrive

Postgres holds the metadata index, entities, search and leaderboards. Not D1.

**Why:** D1 caps at 10 GB per database. Core metadata fits (~6 GB for ~3M
papers), but inferred fields will not without sharding. Postgres also gives
full-text search and pgvector.

**Provider:** Neon (decision 18).

## 5. TypeScript first

- TypeScript for everything: edge, pipeline, enrichment, MCP.
- Python (or Rust) Containers only when needed: TeX and PDF fallback converters,
  or bulk conversion speed during backfill.

**Why:** the edge is I/O-bound, so language is not the bottleneck. TeX and PDF
tooling needs native binaries that Workers cannot run.

## 6. One pipeline, many triggers

- One idempotent job per paper version on Queues: fetch, convert, extract,
  score, enrich, store.
- Triggers: on-demand cache misses, daily OAI-PMH intake, S3 backfill. All
  enqueue the same job.
- Markdown returns immediately; enrichment runs async (`pending` in JSON).
- Source and converter are swappable behind the job. See decision 20.

**Why:** scaling to full coverage means adding triggers, not rewriting.

## 7. On-demand prototype

**Superseded by decision 22.**

- No pre-processing. Papers convert and enrich on first request, then cache.
- HTML is the only source. Broken HTML gets a low quality score.
- Daily intake, backfill, search and leaderboards come later.

**Why:** fastest to ship; decision 6 keeps the path to full coverage open.

## 8. Claude for inferred metadata

- Haiku 4.5 for most fields; Sonnet 5.5 for harder ones (results).
- Batch API for daily intake and backfill.
- Every inferred field is labelled with model and version.
- v1 fields: TL;DR, contributions, paper type, entities, results, artifacts.

**Why:** best extraction quality for cost; structured outputs; Batch API halves bulk cost.

## 9. Monorepo toolchain

| Tool                                       | Role                                   |
| ------------------------------------------ | -------------------------------------- |
| Bun                                        | Package manager and script runner      |
| Turborepo                                  | Task graph and caching (all tasks)     |
| Mise                                       | Tool versions only                     |
| Oxlint                                     | Linting, type-aware rules on           |
| Oxfmt                                      | Formatting, exact version pinned (0.x) |
| tsgo                                       | Type checking                          |
| Vitest + `@cloudflare/vitest-pool-workers` | Tests inside the Workers runtime       |
| Workers runtime                            | Production; Bun is not used at runtime |

**Why:** fast, minimal toolchain. Tests need the real Workers runtime, so Vitest
over `bun test`.

## 10. Effect + Alchemy + Axiom

- Effect for application logic: typed errors, retries, concurrency limits,
  Schema, dependency injection.
- Alchemy v2 (Effect-native) for infrastructure as code.
- Axiom for observability: Cloudflare's native OTel export plus Effect spans
  with domain attributes (paper, converter, fallback, quality, tokens, cost).

**Why:** the pipeline is mostly error handling and coordination. One Effect
Schema drives validation, types, JSON Schema, API docs and MCP tools.

**Risks:** Alchemy v2 is young (verify Workers, R2, Queues, Hyperdrive,
Containers and Postgres provider support; Wrangler as fallback). Effect has a
learning curve. Effect 4 is in release candidate; Alchemy and Effect versions
must align.

## 11. Hono + Drizzle

- Hono for HTTP routing on Workers: drop-in arXiv routes and `/<paper>.<format>`.
  Effect runs inside handlers.
- Validation and OpenAPI via Standard Schema, so Effect Schema stays the single
  source of truth.
- Drizzle for the Postgres schema, `drizzle-kit` migrations and queries,
  wrapped in an Effect service.

**Why:** Hono is the most mature Workers router with a large middleware
ecosystem. Drizzle is TypeScript-native and documented with Hyperdrive.

**Risks:** confirm the Drizzle Postgres driver (`postgres.js` or `pg`) through
Hyperdrive. Drizzle's Effect integration targets Effect 3; wrap it ourselves if
needed on Effect 4.

## 12. Anthropic SDK, no AI framework

- Call Claude through the Anthropic TypeScript SDK, wrapped in an Effect service.
- No Mastra, Vercel AI SDK or Effect AI for now.

**Why:** our LLM work is bulk structured extraction, not agents. The pipeline
depends on Message Batches (50% cost), prompt caching (one paper, many field
extractions), structured outputs and token counting.

**Revisit:** Vercel AI SDK if we build a user-facing chat feature.

## 13. Stateless MCP server

- Official MCP TypeScript SDK, mounted on Hono, stateless.
- Tools are read-only operations on the document tree (decision 14).

**Why:** no per-session state needed for read-only lookups.

**Revisit:** Cloudflare Agents SDK (`McpAgent`) if we need OAuth or per-user sessions.

## 14. Document tree as canonical format

- Each paper version is parsed into one document tree: sections, paragraphs,
  equations, figures, tables, citations, footnotes.
- Every node has a stable anchor (`S3.2`, `E5`, `F2`, `bib.12`), matching
  arXiv's LaTeXML IDs where possible.
- `.md`, `.txt`, `.json`, sections, references, figures, token counts and RAG
  chunks are renderings of the tree.
- Built from LaTeXML output by our tree builder. Sources and converters in
  decision 20.
- Sections are addressed under `/<paper>/sections/` by anchor or slug, avoiding
  collisions with `references.json`, `figures.json` and `outline.json`.
- Tree schema defined once in Effect Schema; JSON format, API docs and MCP tools
  derive from it.

**Why:** makes section fetching, grounded citations and MCP tools precise.
Parsing Markdown after the fact would lose structure LaTeXML already provides.

## 15. Overview in one call

- `outline` (MCP) and `/<paper>/outline.json` return everything an agent needs
  to plan: title, TL;DR, contributions, paper type, section tree with anchors
  and token counts, figure and table list.
- Inferred fields show as `pending` until enrichment completes.

**Why:** the core agent flow is overview, then targeted reads. One round trip
for step 1 keeps it fast and cheap (~3K tokens for a typical question vs ~15K
for the full paper).

## 16. Figures for every model

- Figure images mirrored to R2 and served under `/<paper>/figures/`.
- Each figure node carries caption, image URL and the anchors that reference it.
- Inferred figure descriptions (what it shows, axes, trends, takeaway) for
  text-only models. Phase: later.
- Tables need no description; they are already structured in the tree.

**Why:** captions alone are often too thin for a model that cannot see the image.

## 17. Effect v4

Use Effect v4 across the monorepo.

**Why:** Alchemy v2 requires it (`effect ^4.0.0` as of `alchemy@2.0.0-beta.83`).
HttpApi, SQL and platform modules are aligned on v4.

**Risks:** Alchemy v2 is still in beta. Drizzle's Effect integration may lag v4
(decision 11).

## 18. Neon Postgres

Neon is the Postgres provider, connected through Hyperdrive.

**Why:** per-branch databases for previews, free tier, documented Hyperdrive setup.

## 19. Docs site via Blume

- Public docs site built with Blume (Markdown/MDX, Astro under the hood) in
  `apps/docs`. A day-one feature, launched with the API.
- Covers: drop-in compatibility, formats and URLs, the document tree and anchors,
  JSON schema, `Prefer` behaviour, MCP tools, errors, limits, changelog.
- API reference generated from Hono's OpenAPI; schema reference generated from
  Effect Schema (decision 23).
- Kept up to date: any change to routes, formats, schema, MCP tools or limits
  updates the docs in the same pull request.
- Deployed to Cloudflare with the rest of the stack via Alchemy, at
  `docs.arxivv.org`. Scaffolded when implementation starts.

**Why:** developers and agents need an accurate contract from day one. Blume
also outputs `llms.txt` and raw Markdown routes, so the docs are agent-readable.

## 20. Tree sources and converters

- The tree builder targets LaTeXML's document model, not arXiv's specific HTML.
- Sources, in order:
  1. arXiv's LaTeXML HTML (`/html/{id}v{n}`).
  2. Our own LaTeXML run on the TeX source (`/src/{id}v{n}`) in Containers:
     newer version, extra bindings, longer timeouts. Same tree builder.
  3. PDF converter, only for papers without TeX source. Phase: later.
- Paper-level metadata from OAI-PMH `arXivRaw`.
- Source files also supply `.bib` / `.bbl` for reference resolution and original
  figures.
- Anchors are LaTeXML IDs (`S3.SS2.p3`, `S3.E1`, `bib.bib12`); short aliases
  (`S3.2`) map onto them. Math uses the LaTeX in `alttext`.
- Markdown, text and sections are rendered by our own tree renderer.
- htomd is a fallback inside the tree builder for unrecognised elements, and a
  regression baseline. It is not the main path.
- Benchmark our LaTeXML against arXiv's HTML on ~1,000 papers (errors,
  consistency, speed) before backfill. If ours wins, re-process everything with it.

**Why:** LaTeXML already expands macros, resolves references and numbering, and
assigns hierarchical IDs. Parsing raw TeX ourselves would mean reimplementing a
TeX engine. Targeting the LaTeXML model keeps one parser for every source.

**Risks:** LaTeXML is slow (seconds to minutes per paper) and needs Perl plus
TeX Live (several GB), which may strain Containers image limits.

## 21. Storage layers

Per paper version in R2, under `papers/{id}/v{n}/`:

| Layer    | Key             | Contents                                                          | Rebuilt when                         |
| -------- | --------------- | ----------------------------------------------------------------- | ------------------------------------ |
| Raw      | `raw/…`         | arXiv HTML and assets, source tarball, PDF, metadata              | Never (arXiv versions are immutable) |
| Tree     | `tree.json`     | Canonical tree + schema version, builder version, source, quality | Builder or source changes            |
| Inferred | `inferred.json` | LLM fields + model and prompt version                             | Model or prompts change              |

- Renderings (`.md`, `.txt`, sections, outline) are rendered at the edge from the
  tree and held in Cloudflare's cache. Only bulk dumps are pre-rendered.
- Public `.json` = tree + inferred metadata.
- Postgres is an index with pointers into R2.

**Why:** rebuild any layer without touching arXiv or re-paying for the others.
Reprocessing is "rebuild everything below version X". Renderer changes never
need reprocessing.

## 22. Production, on-demand

Supersedes decision 7. Production-grade from day one; coverage is still
on-demand.

- No throwaway demo path. Core decisions (schema, storage, versioning,
  observability, access) are built properly now.
- v1 sources: arXiv HTML plus our own LaTeXML fallback (decision 20). PDF later.
- First request builds the tree synchronously from arXiv HTML and returns it.
  If quality is low, the LaTeXML fallback runs async and the tree is upgraded
  when it finishes.
- One build per paper version at a time: concurrent requests are coalesced.
- All arXiv fetches go through one global rate limiter with an identifying
  User-Agent. Raw inputs are stored permanently (decision 21), so each version is
  fetched once.
- Later: daily intake, backfill, search, leaderboards, PDF converter.

**Why:** the on-demand scope is small; the decisions underneath it are the
expensive ones to change later.

## 23. JSON compatibility

- The public JSON (metadata + content tree) carries a major `schema` version.
- Within a major version, changes are additive only: new fields, new node types.
  Clients must ignore what they do not recognise.
- Renames, removals and structural changes ship as a new major version, served
  alongside the previous one for a published deprecation period.
- The MCP tools and OpenAPI docs follow the same version.

**Why:** developers and agents code against field names and structure. Additive
changes keep them working; explicit majors make breaking changes visible.

## 24. Version semantics

- Unversioned URLs (`/1706.03762.md`) serve the latest version, like arXiv.
- Responses state the version and link to the permanent versioned URL
  (`/1706.03762v7.md`).
- Versioned URLs are immutable and cached indefinitely. Unversioned URLs are
  purged when a new version appears.
- Latest-version pointers come from a daily OAI-PMH metadata harvest (metadata
  only, no conversion), stored in Postgres. This runs from day one, even though
  content stays on-demand.

**Why:** matches arXiv's behaviour, while giving agents a stable citation URL.
The metadata harvest is cheap and avoids checking arXiv on every request.

## 25. Open access, ready to limit

- Launch fully open: no sign-up, no API keys.
- Built so limits can be switched on within hours, without a redesign:
  - Rate limiting middleware on every route from day one, with generous per-IP
    limits set by config, not code.
  - Auth middleware in place but permissive, so API keys can be required by
    flipping config.
  - Cloudflare bot protection and WAF rules in front of the Workers.
  - Usage logged per IP and User-Agent in Axiom, so heavy users are visible
    before limits are needed.
- LLM enrichment has its own global daily budget and queue rate, independent of
  request traffic. Anonymous traffic can never run up an unbounded Claude bill.

**Why:** zero friction at launch, with the controls already built for when
traffic or cost demands them.

## 26. First-request behaviour

- Default: build the tree from arXiv HTML and return content in the same request
  (~1–3 s). Inferred fields are `pending`, with a `Retry-After` hint.
- Opt in to waiting: `Prefer: wait=N` or `?wait=N`, capped at 60 s. Returns
  whatever is ready by then.
- Opt in to async: `Prefer: respond-async` or `?async`. Returns `202 Accepted`
  with a `Location` to poll.
- Responses confirm the choice with `Preference-Applied`.
- MCP tools take an equivalent `wait` argument.
- On-demand enrichment uses the standard Claude API; the Batch API is reserved
  for intake and backfill.

**Why:** content is always fast; AI fields take ~5–40 s. `Prefer` (RFC 7240) is
the standard way to let clients choose, and query parameters cover agents that
can only fetch plain URLs.

## 27. Quality score

- Score from 0 to 1 per tree, from: LaTeXML error count (`ltx_ERROR`), missing or
  empty sections, math without LaTeX, unresolved citations, figures without images.
- Below 0.8 triggers our own LaTeXML fallback (decision 20).
- Exposed in the JSON (`quality`) and the `X-Arxivv-Quality` header.

**Why:** pipelines and agents can filter or fall back; we know which papers to improve.

## 28. API contract

- Errors use Problem Details (RFC 9457) with stable error codes.
- Our responses carry `X-Arxivv-Schema`, `X-Arxivv-Version`, `X-Arxivv-Quality`
  and `X-Arxivv-Source` headers.
- Drop-in routes return arXiv's responses unchanged (decision 1).

**Why:** standard, machine-readable errors; metadata visible without parsing the body.

## 29. Environments and CI/CD

- Three Alchemy stages: dev, staging, production.
- Every pull request gets a preview deploy with its own Neon branch.
- GitHub Actions: Oxlint, Oxfmt check, tsgo, Vitest.
- Merge to `main` deploys staging; a tagged release deploys production.
- Secrets from Infisical via Alchemy (decision 33). Rollback by redeploying the
  previous version.

**Why:** safe, reviewable changes with production-like previews.

## 30. Testing

- Unit tests with Vitest in the Workers runtime (decision 9).
- Golden corpus of ~200 papers across fields, eras and known LaTeXML failures.
  Tree output is snapshot-compared on every pipeline change.
- Eval set for inferred fields, run before any model or prompt change.

**Why:** the tree builder and prompts are where silent regressions happen.

## 31. Service targets and alerting

- Targets: 99.9% availability; cached responses under 200 ms (p95); first-request
  content under 5 s (p95).
- Axiom dashboards: latency, errors, cache hit rate, arXiv fetch rate, fallback
  rate, Claude spend, queue depth.
- Alerts: target breaches, Claude budget at 80%, arXiv rate-limit responses.

**Why:** visibility into the three things that can hurt us: speed, cost, and arXiv.

## 32. Monorepo layout

| Path                 | Contents                                    |
| -------------------- | ------------------------------------------- |
| `apps/edge`          | Hono Worker: drop-in routes and our formats |
| `apps/mcp`           | MCP server                                  |
| `apps/pipeline`      | Queue consumers: build, fallback, enrich    |
| `apps/docs`          | Docs site (Blume)                           |
| `containers/latexml` | Our own LaTeXML runner                      |
| `packages/schema`    | Effect Schema: tree, metadata, API types    |
| `packages/tree`      | Tree builder and renderers                  |
| `packages/db`        | Drizzle schema, migrations, queries         |
| `packages/arxiv`     | Rate-limited arXiv client                   |
| `packages/infra`     | Alchemy resources and stages                |

**Why:** MCP deploys independently and can move to Agents SDK later. One tree
package means Markdown renders identically in edge, pipeline and MCP.

## 33. Secrets in Infisical

- All secrets live in Infisical and are loaded by Alchemy's `Infisical.Secrets`
  module. Nothing secret in the repo, `.env` files or GitHub secrets.
- Covers deploy secrets (Cloudflare API token, Neon API key) and runtime
  secrets bound to Workers and Containers (Anthropic API key, Axiom token).
- Alchemy stages map to Infisical environments (`dev`, `prod`; decision 35).
- Local: Universal Auth machine identity via `alchemy profile edit --add Infisical`.
- CI: GitHub Actions OIDC with `INFISICAL_IDENTITY_ID` (`id-token: write`), so no
  long-lived Infisical token in GitHub.

**Why:** one source of truth for secrets across local, CI and every stage, with
no static credentials in CI.

## 34. No Claude spending cap

Amends decisions 25 and 31.

- No global daily budget on LLM enrichment for now.
- Keep a queue concurrency limit (operational protection, not a cost cap).
- Claude spend stays on the Axiom dashboard; the "budget at 80%" alert is dropped.

**Risk:** with fully open access, enrichment cost scales with anonymous traffic.
The per-IP rate limit (decision 36) is the main control.

## 35. Local + production only

Amends decisions 29 and 33.

- Two stages: `dev` (local) and `prod`. No staging, no per-PR preview deploys,
  no Neon preview branches.
- CI runs Oxlint, Oxfmt, tsgo, Vitest and the golden corpus on every pull request.
- Merge to `main` deploys production. Rollback by redeploying the previous version.
- Infisical environments: `dev` and `prod`.

**Why:** test in production for now; keep the pipeline simple until there are users
to protect. The golden corpus (decision 30) is the main safety net.

## 36. Launch limits

Amends decisions 23 and 25.

- Per-IP rate limit at launch: 60 requests per minute (config, not code).
- Deprecation period for an old major schema version: 6 months.

## 37. Single Axiom dataset

- One Axiom dataset for all stages. Every event carries a `stage` attribute
  (`dev` or `prod`); dashboards and alerts filter on `stage = prod`.

**Why:** simplest setup for now; stage filtering keeps local noise out of
production views.

## 38. arXiv client identity

- Every request to arXiv (HTML, source, API, OAI-PMH) sends
  `User-Agent: arxivv/<version> (+https://arxivv.org; mailto:x@jxd.dev)`.
- Requests go through the global rate limiter (decision 22).

**Why:** arXiv asks automated clients to identify themselves with a contact
address, so they can reach us instead of blocking us.

## 39. v1 sources: arXiv HTML only

Amends decisions 20 and 22.

- v1 builds trees from arXiv's HTML only. The LaTeXML fallback is a typed stub
  (`source: "latexml-oxide"` reserved; build job returns `FallbackUnavailable`).
- Quality score, `source` field and the fallback trigger stay in place, so wiring
  the container in later is additive.
- v1 fetches only `/html/{idv}` (and its figure assets) and OAI-PMH. `/src` is not
  fetched; arXiv's `robots.txt` disallows it for bots.

**Why:** running LaTeXML needs a Container image, which needs Docker to build;
none locally. HTML covers ~97% of papers for launch.

## 40. latexml-oxide for the fallback

- When the fallback ships, use `latexml-oxide` (Rust port of LaTeXML, CC0,
  what arXiv itself now runs: median 3 s/paper, P99 35 s, 1.8 GB image).
- Image: `FROM ghcr.io/dginev/latexml-oxide:<ver>` plus a thin HTTP wrapper,
  built in GitHub Actions and pushed to `registry.cloudflare.com`; Alchemy
  references it by digest (no local Docker).
- Invocation mirrors arXiv's: `--whatsin=directory --pmml --mathtex
  --noinvisibletimes --format=html5 --nodefaultresources --timeout=180
  --max-memory=6144 --preload=ar5iv.sty`.
- Instance: custom 1 vCPU / 4–6 GiB / 20 GB disk; `sleepAfter` 60 s.

## 41. Toolchain versions

Amends decision 9. Verified 2026-10-14.

| Tool          | Version                                      | Note                                                           |
| ------------- | -------------------------------------------- | -------------------------------------------------------------- |
| Bun           | 1.4.3                                        |                                                                |
| Node          | 24.21.0                                      | Needed on PATH for the Alchemy CLI shebang                     |
| TypeScript    | 7.0.2                                        | Native compiler; `tsc`. Replaces tsgo                          |
| Turborepo     | 2.11.8                                       |                                                                |
| Oxlint        | 1.88.0 + oxlint-tsgolint 7.0.2004            | Type-aware on                                                  |
| Oxfmt         | 0.73.0                                       | Exact pin                                                      |
| Vitest        | 4.1.11 for Workers packages, 5.0.4 elsewhere | `@cloudflare/vitest-plugin` 1.4.2 replaces the deprecated pool |
| Effect        | 4.0.4                                        |                                                                |
| Alchemy       | 2.0.0-beta.83                                | Exact pin; beta churn                                          |
| Hono          | 4.13.13                                      | Default router; extension inside the regex param               |
| MCP           | `@modelcontextprotocol/server` 2.3.1         | Stateless by design (spec 2026-07-28)                          |
| Anthropic SDK | 0.133.0                                      |                                                                |
| Blume         | 2.2.3                                        |                                                                |
| workers-types | 5.x                                          | No compat-date variants; pin exact                             |

## 42. Drizzle + pg, Effect wrapper

- Driver: node-postgres (`pg`) via `drizzle-orm/node-postgres`. Cloudflare says
  Postgres.js + Drizzle over Hyperdrive is unsupported.
- Hyperdrive origin: Neon **direct** endpoint (not the pooler). New `pg.Client`
  per request; never global.
- No published Drizzle–Effect 4 integration yet (drizzle 1.0 rc fix merged, not
  released). Wrap calls in `Effect.tryPromise` inside a `Db` service; swap in
  `drizzle-orm/effect-postgres` when it ships.
- Migrations: drizzle-kit against Neon's direct URL, applied by Alchemy's Neon
  `migrations` prop at deploy.

## 43. Workers Cache for responses

- Enable Workers Cache on the edge Worker (`cache.enabled`, cross-version). Hits
  are served without running the Worker, concurrent misses collapse, `Vary`
  and `stale-while-revalidate` are honoured, purge by `Cache-Tag`.
- Versioned paper URLs: `public, max-age=31536000, immutable`.
- Unversioned URLs: `public, max-age=3600, stale-while-revalidate=86400`,
  `Cache-Tag: paper:{id}`; purged when the harvest sees a new version.
- Responses with `inferred.status = pending`: `max-age=30`.
- Any response where a `Prefer` was applied: `no-store`.

## 44. Coalescing and arXiv gate via Durable Objects

- `PaperBuilder` DO, one per paper version: performs the first-request build and
  dedupes concurrent requests (decision 22).
- `ArxivGate` DO singleton: token bucket for every outbound arXiv request
  (default 1 req/s, burst 4, configurable), decision 38 User-Agent.
- Both live in the edge Worker script; the pipeline Worker reaches them by
  binding.

## 45. Approximate token counts

- v1 token counts are `ceil(chars / 4)` per node, labelled
  `{ "approx": n, "method": "chars/4" }`.
- No local Claude tokenizer exists; OpenAI tokenizers undercount Claude by
  15–20%. Calibrate against `count_tokens` later if needed.

## 46. Alchemy state and auth

- State store: `Cloudflare.state()` (shared across laptop and CI). Requires the
  Secrets Store Write token permission (confirmed present).
- Cloud credentials (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  `NEON_API_KEY`, `AXIOM_TOKEN`, `AXIOM_DATASET`, `ANTHROPIC_API_KEY`) are read
  from Infisical by Alchemy; only Infisical bootstrap credentials are in the env.
- Local: `alchemy profile edit --add Infisical --method universal-auth
  --set clientId=env:INFISICAL_CLIENT_ID --set clientSecret=env:INFISICAL_CLIENT_SECRET`
  (one-time). CI: OIDC via `INFISICAL_IDENTITY_ID`, `CI=true`, `--yes`.
- Deploys of `prod` are serialised with a GitHub `concurrency` group; avoid
  laptop and CI deploys at the same time (no lock in the state store).

## 47. Effect v4 conventions

- `Context.Service` for services; `static readonly layer`, `layerTest`.
- `Effect.fn("Name.method")` for traced functions; `Schema.TaggedError` for errors.
- `ManagedRuntime` memoised per isolate, `env` fed via
  `ConfigProvider.fromUnknown`; one span per request; OTLP flush in `waitUntil`.
- Effect OTLP exporter (`effect/observability`) to Axiom for spans and logs;
  Cloudflare native logs stay on.
- Source of truth for the API: `node_modules/effect/AGENTS.md` and
  `node_modules/effect/ai-docs`. v3 idioms (`Context.Tag`, `Effect.Service`,
  `catchAll`, `Schema.Literal(a, b)`) are not used.

## 48. MCP on its own host

- The MCP Worker serves `mcp.arxivv.org/mcp`. The edge proxies `arxivv.org/mcp*`
  to it over HTTP (`MCP_URL`), so the documented endpoint stays `arxivv.org/mcp`.
- MCP reaches the edge through a service binding (`EDGE`).

**Why:** Alchemy async Workers cannot form a binding cycle (edge→mcp→edge hangs
at stack resolution).

## 49. Flat migrations directory

- drizzle-kit 0.31 writes `packages/db/drizzle/` (with `meta/`), which Alchemy's
  Neon migration runner rejects. `bun run db:generate` also exports the `.sql`
  files to `packages/db/migrations/`, which Alchemy applies. A test keeps the
  two in sync.

## 50. Hyperdrive query cache off

- Hyperdrive caches non-mutating query results for ~60 s by default. Our reads
  must see our own writes immediately (paper rows after an OAI upsert, tree and
  inferred status flags), so `caching: { disabled: true }`.

**Why:** the first production request returned 404 "Unknown paper" for a minute
after the upsert because the empty `getPaper` result had been cached. Workers
Cache already covers response caching, so nothing is lost.

## 51. Production launch notes

Learned on the first deploy (2026-10-14):

- Neon free plan caps history retention at 6 h; `historyRetentionSeconds: 21600`.
- If a deploy fails after a provider created the resource, rerun once with
  `--adopt` to take it over.
- The arXiv gate has two buckets: `build` (decision 44 rates) and `proxy`
  (10× rps, 5× burst) so the drop-in proxy is usable by many clients at once.
- Alchemy's state store needs the Cloudflare token to be scoped to the account
  that owns `arxivv.org` and to include Secrets Store Write; a token for another
  account fails with `Unauthorized: Authentication error`.
- First real build: 3.5 s; cached hit: ~100 ms; enrichment (Haiku + Sonnet):
  ~12 s.

## 52. Root page and independence notice

Amends decision 1 for one path: `GET /` on `arxivv.org` (and workers.dev) serves
our own landing page instead of proxying arXiv's homepage. Alias hosts
(`export.`, `oaipmh.`, `rss.`) still proxy their root.

- The page leads with a notice: independent experiment; not affiliated with,
  endorsed by, or operated by arXiv or Cornell University; name chosen for
  convenience; arXiv is a registered trademark of Cornell University.
- It carries arXiv's recommended acknowledgement for API users verbatim
  ("Thank you to arXiv for use of its open access interoperability. This
  service was not reviewed or approved by, nor does it necessarily express or
  reflect the policies or opinions of, arXiv.").
- The same notice appears in `llms.txt`, the docs home page, a docs "About and
  independence" page, and the README. Contact: x@jxd.dev.
- `Accept: text/markdown` (or `text/plain`) returns the page as Markdown.

**Why:** arXiv's brand guidelines prohibit using "arXiv" in project names that
imply an official connection, and allow the name only to acknowledge use of
arXiv's API or data. The root page is where a visitor first lands, so that is
where independence must be unmistakable. The name itself remains a risk the
project owner accepts.

## 53. Response cache resets on deploy

Amends decision 43: `crossVersionCache` is off. Each deploy starts with an
empty Workers Cache.

**Why:** with cross-version caching on, a proxied arXiv response for `/`
(cached before decision 52) kept being served after the landing page shipped,
and there is no deploy-time purge hook. Re-warming is cheap: paper responses
are rendered from R2 in milliseconds. Tag purges (decision 24) still work
within a version.

## 54. Host-dependent responses stay out of Workers Cache

Corrects the cause given in decision 53. Workers Cache keys responses by path,
not hostname, and all four hosts share one Worker. So `rss.arxivv.org/` and
`arxivv.org/` share one cache entry, and whichever host fills it is served to
every host. On 2026-10-20, `rss.arxiv.org`'s root page was served as the
arxivv.org homepage for about an hour.

- Proxied responses get `Cache-Control: private`, keeping arXiv's other
  directives except `public` and `s-maxage`. Browsers may still cache them.
- The landing page is `private, max-age=3600`.
- Paper formats, `/openapi.json` and `/llms.txt` stay public: they are the same
  on every host.

**Why:** Workers Cache has no option to add the hostname to the key. Proxied
traffic now always reaches the Worker and the `proxy` gate bucket; arXiv's own
CDN still absorbs repeat requests.

## 55. Papers by date, from a harvested window

Amends decision 24's harvest schedule and starts the "search" item deferred in
decision 22, scoped to one use case: list papers submitted between two dates,
with rough metadata.

- `GET /papers.json?from=&to=` (and MCP `search_papers`) reads Postgres only and
  never builds. It filters on the v1 `submitted_at`, newest first, keyset-paged.
  Each entry carries arXiv metadata, the abstract and a `withdrawn` flag.
- Coverage is a harvested window, not on-demand. The daily cron moves to
  04:00 UTC and harvests today. An hourly cron (`:05`) harvests the newest day
  without a complete run: yesterday just after midnight, then one missing day
  per hour back to `COVERAGE_FROM` (2026-07-24, 90 days before launch). Responses
  state `coverage.from`.
- The harvest upserts each OAI page in bulk (`upsertManyFromOai`: one
  transaction and three statements per 500 records) instead of one connection
  and transaction per record. Per-record upserts took ~75 ms each: the
  2026-10-15 run took 10 minutes for 8,164 records, and every weekday run after
  it was killed at the 15-minute cron limit without logging, so those days were
  missing. The backfill re-harvests them.
- One day per invocation keeps each run well inside the cron CPU, wall-time
  and subrequest limits.
- A day counts as harvested when an `ok` run for it started after the day ended
  (UTC). The backfill therefore also repairs days whose daily run failed.
- Filtering on the v1 date, not the announcement date: arXivRaw has no
  announcement date, and OAI-PMH datestamps move whenever a record is edited.
- Withdrawn follows arxiv-browse: the latest version has source flag `I` or
  size `0kb`.
- New error code `invalid-query` (400) for bad parameters.

**Why:** arXiv announces at 20:00 US Eastern and OAI-PMH carries the batch from
about 22:30, under the current UTC datestamp. The old 03:00 run harvested only
the previous UTC day, so each batch arrived a day late, and in winter 03:00 UTC
is before the update. Fetching missing days on request would add arXiv latency
and day tracking to the request path; a fixed window is simpler. The full
history can follow by moving `COVERAGE_FROM`.

## 56. Backfill five days per run

Amends decision 55: each hourly backfill run harvests up to five missing days,
newest first, instead of one.

**Why:** with bulk upserts, the first production backfill took 41 s for 3,046
records (datestamp 2026-10-21). Five days fit easily in the hourly cron's
15-minute limit, and the 90-day window fills in about 18 hours instead of
about 4 days.

## 57. Root redirects to the docs

Amends decision 52: `GET /` on `arxivv.org` (and workers.dev) answers `302` to
`https://docs.arxivv.org/` instead of serving its own landing page. The
Markdown variant is gone. Alias hosts still proxy their root.

- The redirect is `Cache-Control: private, max-age=3600` (decision 54).
- The independence notice and arXiv's acknowledgement stay on the docs home
  page, the docs "About and independence" page, `llms.txt` and the README.

**Why:** the landing page repeated the docs home page, so there were two pages
to keep in step. The docs home page leads with the same notice, so a visitor
still sees it first. `302`, not `301`, so the root can become a page again.

## 58. OpenPanel analytics on the docs site

`docs.arxivv.org` loads OpenPanel's script tag through Blume's `script()`
analytics adapter: screen views, outgoing links and `data-track` attributes.
The edge and MCP Workers are not tracked.

- The client ID is public (it ships in the page) and lives in
  `apps/docs/blume.config.ts`.
- Blume emits analytics in production builds only.

**Why:** there was no view of docs traffic. Blume has no OpenPanel adapter, so
the install snippet goes in as two `script()` entries.

## 59. Manual deploys

Amends decisions 35 and 46 for CI: the `deploy.yml` workflow is removed.
Production deploys run by hand: `bun run build --filter=arxivv-docs`, then
`bun run deploy`, using the local Infisical profile. `ci.yml` still runs lint,
format, typecheck and tests on pull requests and pushes to `main`.

**Why:** the workflow had not deployed since 2026-10-20, first because of
GitHub billing and then because Infisical rejected the Actions OIDC subject.
For one maintainer, a local deploy is less to keep working than the OIDC
trust between GitHub and Infisical.
