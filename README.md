# arXivv

> **Not arXiv.** arXivv is an independent experiment and is not affiliated with,
> endorsed by, or operated by arXiv or Cornell University. The name was chosen for
> convenience (swap one letter in an arXiv URL). arXiv is a registered trademark of
> Cornell University. Thank you to arXiv for use of its open access
> interoperability; this service was not reviewed or approved by arXiv.

The missing data layer for arXiv, built for AI and LLMs. Live at
[arxivv.org](https://arxivv.org); docs at [docs.arxivv.org](https://docs.arxivv.org).

```sh
curl https://arxivv.org/1706.03762.md              # Markdown, latest version
curl https://arxivv.org/1706.03762v7.json          # metadata + document tree + inferred fields
curl https://arxivv.org/1706.03762/outline.json    # one-call overview for agents
curl https://arxivv.org/1706.03762/sections/S3.2.md
```

MCP server: `https://arxivv.org/mcp` (stateless; tools `search_papers`, `outline`,
`read`, `cite`, `references`, `figure`, `equation`, `search_paper`).

- **Drop-in:** swap `arxiv.org` for `arxivv.org` in any URL or client. Everything keeps working.
- **Our formats:** add an extension to a paper ID: `arxivv.org/1706.03762.md`.

## arXiv today

| Format     | URL                                                   | Notes                                   |
| ---------- | ----------------------------------------------------- | --------------------------------------- |
| Abstract   | `arxiv.org/abs/1706.03762`                            | HTML landing page                       |
| PDF        | `arxiv.org/pdf/1706.03762`                            | Every paper                             |
| HTML       | `arxiv.org/html/1706.03762`                           | LaTeXML; ~97% render, ~75% cleanly      |
| Source     | `arxiv.org/src/1706.03762`                            | Gzipped TeX (alias `/e-print/`)         |
| BibTeX     | `arxiv.org/bibtex/1706.03762`                         | Plain text                              |
| Listings   | `arxiv.org/list/cs.AI/new`                            | Also `/recent`, `/pastweek`, `/2024-01` |
| Search     | `arxiv.org/search/?query=attention&searchtype=all`    | HTML                                    |
| Query API  | `export.arxiv.org/api/query?id_list=1706.03762`       | Atom XML                                |
| OAI-PMH    | `oaipmh.arxiv.org/oai`                                | Bulk metadata XML                       |
| RSS / Atom | `rss.arxiv.org/rss/cs.AI`, `rss.arxiv.org/atom/cs.AI` | Daily new papers                        |
| Bulk       | `s3://arxiv/pdf/`, `s3://arxiv/src/`                  | Requester pays                          |
| DOI        | `doi.org/10.48550/arXiv.1706.03762`                   | Redirects to abstract                   |

Paper URLs accept versions (`1706.03762v7`) and old-style IDs (`hep-th/9901001`).
PostScript (`/ps/`) is gone; DVI (`/dvi/`) is rare.

**Metadata:** title, authors (name strings), abstract, categories, comments,
journal ref, DOI, licence, versions. CC0.

**Gaps:** no Markdown, no JSON, no section or reference access, broken HTML for
~25% of papers, no agent interface, tight rate limits.

## arXivv

### Drop-in

Same paths, parameters and responses as arXiv on every host:
`arxivv.org`, `export.arxivv.org`, `oaipmh.arxivv.org`, `rss.arxivv.org`.

### Document model

Every paper is parsed into one canonical document tree: sections, paragraphs,
equations (LaTeX), figures, tables, citations, footnotes. Every node has a
stable anchor (`S3.2`, `E5`, `F2`, `bib.12`), based on LaTeXML's IDs.

Markdown, JSON, plain text, sections, references, figures, token counts and
RAG chunks are all renderings of this tree.

| Source                        | Role                                           |
| ----------------------------- | ---------------------------------------------- |
| arXiv's LaTeXML HTML          | Primary                                        |
| Our own LaTeXML on TeX source | Fallback when arXiv's HTML fails or scores low |
| PDF converter                 | Last resort, papers without TeX (later)        |

Per paper version we store the raw inputs, the tree and the inferred metadata
separately, so each can be rebuilt without the others.

### Our formats

Rule: `/<paper>.<format>`, with `md`, `json` or `txt`. Parts of a paper live
under `/<paper>/`, addressed by anchor or slug.

| Resource         | URL                                                    |
| ---------------- | ------------------------------------------------------ |
| Markdown         | `arxivv.org/1706.03762.md`                             |
| JSON             | `arxivv.org/1706.03762.json`                           |
| Plain text       | `arxivv.org/1706.03762.txt`                            |
| Version          | `arxivv.org/1706.03762v7.md`                           |
| Metadata         | `arxivv.org/1706.03762/metadata.json`                  |
| Papers by date   | `arxivv.org/papers.json?from=2026-10-20&to=2026-10-21` |
| Overview         | `arxivv.org/1706.03762/outline.json`                   |
| Section          | `arxivv.org/1706.03762/sections/S3.2.md`               |
| Section by slug  | `arxivv.org/1706.03762/sections/introduction.md`       |
| References       | `arxivv.org/1706.03762/references.json`                |
| Figures & tables | `arxivv.org/1706.03762/figures.json`                   |
| Figure           | `arxivv.org/1706.03762/figures/F2.json`                |
| Version diff     | `arxivv.org/1706.03762/v1..v7.diff`                    |
| Listings         | `arxivv.org/list/cs.AI/new.json`                       |
| Search           | `arxivv.org/search.json?q=attention`                   |
| Feeds            | `arxivv.org/feed/cs.AI.json`                           |
| MCP server       | `arxivv.org/mcp`                                       |
| Docs             | `docs.arxivv.org`                                      |
| llms.txt         | `arxivv.org/llms.txt`                                  |
| Bulk dumps       | `arxivv.org/bulk`                                      |

## Features

**Markdown**

- Every paper, rendered from the document tree.
- Math as LaTeX, tables as Markdown, figures as captions with image links.
- Section-level fetching and per-node token counts, to fit context windows.
- Stable anchors for grounded citations: every quote links to its source node.

**Extracted metadata**

- Parsed authors with ORCID and affiliations.
- References resolved to arXiv IDs and DOIs.
- Figures, tables, section outline, version history.
- Conversion quality score per paper.

**Inferred metadata (LLM)**

Generated per paper and labelled as inferred, with model and version.

v1 ships the fields with the most value to agents at the lowest cost. Entities
plus results give us leaderboards that are hard to replicate.

| Field               | Example                                              | Use                              | Phase |
| ------------------- | ---------------------------------------------------- | -------------------------------- | ----- |
| TL;DR               | One-sentence summary                                 | Triage, previews, cheap context  | v1    |
| Contributions       | 3–5 bullet claims                                    | Grounded answers, comparison     | v1    |
| Paper type          | Method, benchmark, survey, theory, position, dataset | Filtering                        | v1    |
| Entities            | Tasks, methods, datasets, metrics, models            | Knowledge graph, faceted search  | v1    |
| Results             | Benchmark, metric, score, baseline                   | Leaderboards, SOTA tracking      | v1    |
| Artifacts           | Code, data, model weights, project page links        | Reproducibility, agent follow-up | v1    |
| Citation intent     | Builds on, compares to, uses, critiques              | Smarter citation graph           | Later |
| Q&A pairs           | Questions the paper answers, with section anchors    | RAG, evals, fine-tuning          | Later |
| Compute             | Hardware, GPU hours, parameter counts                | Cost and scale analysis          | Later |
| Limitations         | Stated and inferred weaknesses                       | Critical reading, review         | Later |
| Topics              | Fine-grained taxonomy beyond arXiv categories        | Discovery, routing               | Later |
| Prerequisites       | Concepts and papers to read first                    | Learning paths, explanations     | Later |
| Figure descriptions | What each figure shows: axes, trends, takeaway       | Figures for text-only models     | Later |

**Docs**

- Day-one docs site (Blume): formats, document tree, JSON schema, MCP tools,
  errors and limits. Generated API and schema references, kept in sync with
  every change.

**Access**

- MCP server built on the document tree: `outline`, `read`, `cite`,
  `references`, `figure`, `equation`, `search_paper`, plus `search_papers` to
  list papers by submission date.
- Overview in one call: `outline` returns title, TL;DR, contributions, section
  tree with anchors and token counts, and figure and table list. Agents then
  fetch only the sections and figures they need (~3K tokens vs ~15K for the
  full paper).
- Figures for every model: images mirrored to R2 for vision models; captions
  and descriptions for text-only models.
- Keyword and semantic search over full text.
- JSON feeds with webhooks for new papers.
- Bulk JSONL / Parquet dumps with daily deltas.
- Generous rate limits.

## Development

```sh
mise install && bun install
bun run typecheck && bun run test && bun run lint
bun run plan      # Alchemy plan for prod (needs the Infisical profile, see packages/infra/README.md)
bun run build --filter=arxivv-docs && bun run deploy   # deploys are manual; CI only runs checks
```

Layout: `apps/{edge,pipeline,mcp,docs}`, `packages/{schema,tree,arxiv,db,infra}`.
Build contract: [docs/architecture.md](docs/architecture.md).

## Stack

A TypeScript monorepo on Cloudflare. Decisions and rationale:
[docs/decisions.md](docs/decisions.md).

| Layer     | Choice                                            |
| --------- | ------------------------------------------------- |
| Edge      | Workers: drop-in routes, `/<paper>.<format>`, MCP |
| Storage   | R2: paper artifacts and arXiv mirror              |
| Database  | Postgres via Hyperdrive                           |
| Pipeline  | Queues + Workers; Containers for our own LaTeXML  |
| Inference | Claude Haiku 4.5, Sonnet 5.5                      |
| Logic     | Effect                                            |
| HTTP      | Hono                                              |
| ORM       | Drizzle                                           |
| Infra     | Alchemy                                           |
| Secrets   | Infisical (via Alchemy)                           |
| Telemetry | Axiom                                             |
| Tooling   | Bun, Turborepo, Mise, Oxlint, Oxfmt, tsgo, Vitest |
| Docs      | Blume                                             |
