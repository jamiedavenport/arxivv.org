# Decisions

Technical decisions for arXivv. Newest at the bottom. Change a decision by
adding a new entry that supersedes it.

| #   | Date       | Decision                     | Status   |
| --- | ---------- | ---------------------------- | -------- |
| 1   | 2026-10-14 | Drop-in API + own formats    | Accepted |
| 2   | 2026-10-14 | Cloudflare                   | Accepted |
| 3   | 2026-10-14 | R2 as artifact store         | Accepted |
| 4   | 2026-10-14 | Postgres via Hyperdrive      | Accepted |
| 5   | 2026-10-14 | TypeScript first             | Accepted |
| 6   | 2026-10-14 | One pipeline, many triggers  | Accepted |
| 7   | 2026-10-14 | On-demand prototype          | Accepted |
| 8   | 2026-10-14 | Claude for inferred metadata | Accepted |
| 9   | 2026-10-14 | Monorepo toolchain           | Accepted |
| 10  | 2026-10-14 | Effect + Alchemy + Axiom     | Accepted |

## 1. Drop-in API + own formats

- Every arXiv path, parameter and response works unchanged on `arxivv.org`,
  `export.arxivv.org`, `oaipmh.arxivv.org` and `rss.arxivv.org`.
- Our formats follow one rule: `/<paper>.<format>` (`md`, `json`, `txt`).

**Why:** zero-effort adoption for existing arXiv clients; one memorable rule for ours.

## 2. Cloudflare

Host everything on Cloudflare: Workers, R2, Queues, Hyperdrive, Containers.

**Why:** edge latency for a read-heavy API, no egress fees on R2 for bulk dumps.

## 3. R2 as artifact store

- Per-paper artifacts live in R2, keyed by ID and version (`1706.03762v7.md`).
- `/<paper>.<format>` is a single R2 read, no database.
- Mirror arXiv PDF, source and HTML into R2 instead of proxying arXiv.

**Why:** keeps the edge I/O-bound. Proxying would inherit arXiv's rate limits,
the biggest scaling risk.

## 4. Postgres via Hyperdrive

Postgres holds the metadata index, entities, search and leaderboards. Not D1.

**Why:** D1 caps at 10 GB per database. Core metadata fits (~6 GB for ~3M
papers), but inferred fields will not without sharding. Postgres also gives
full-text search and pgvector.

**Open:** provider (Neon or PlanetScale).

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
- Converter is swappable behind the job. htomd (TypeScript port) first;
  benchmark the Rust port before backfill.

**Why:** scaling to full coverage means adding triggers, not rewriting.

## 7. On-demand prototype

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

| Tool                                      | Role                                    |
| ----------------------------------------- | --------------------------------------- |
| Bun                                       | Package manager and script runner       |
| Turborepo                                 | Task graph and caching (all tasks)      |
| Mise                                      | Tool versions only                      |
| Oxlint                                    | Linting, type-aware rules on            |
| Oxfmt                                     | Formatting, exact version pinned (0.x)  |
| tsgo                                      | Type checking                           |
| Vitest + `@cloudflare/vitest-pool-workers`| Tests inside the Workers runtime        |
| Workers runtime                           | Production; Bun is not used at runtime  |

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
