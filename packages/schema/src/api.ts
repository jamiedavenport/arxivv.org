import { Schema } from "effect";
import { Idv, PaperId, Version } from "./ids.ts";
import { PaperMetadata } from "./metadata.ts";
import { Quality } from "./quality.ts";
import { InferredStatus, Inferred, SchemaVersion } from "./stored.ts";
import { Cell, Document, Reference } from "./tree.ts";

const Count = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const Tokens = Schema.Struct({
  approx: Count,
  method: Schema.Literal("chars/4"),
}).annotate({ identifier: "Tokens", description: "Approximate token count, `ceil(chars / 4)`" });
export type Tokens = typeof Tokens.Type;

const PaperUrls = Schema.Struct({
  arxiv: Schema.Struct({ abs: Schema.String, pdf: Schema.String, html: Schema.String }),
  arxivv: Schema.Struct({
    json: Schema.String,
    md: Schema.String,
    txt: Schema.String,
    outline: Schema.String,
  }),
});

const BuildInfo = Schema.Struct({
  source: Schema.String,
  builder: Schema.String,
  builtAt: Schema.String,
  quality: Quality,
});

export const PaperJson = Schema.Struct({
  schema: SchemaVersion,
  id: PaperId,
  version: Version,
  latestVersion: Version,
  idv: Idv,
  urls: PaperUrls,
  metadata: PaperMetadata,
  build: BuildInfo,
  tokens: Tokens,
  content: Document,
  inferred: Inferred,
}).annotate({ identifier: "PaperJson", description: "Full paper: `/{idv}.json`" });
export type PaperJson = typeof PaperJson.Type;

export const MetadataJson = Schema.Struct({
  schema: SchemaVersion,
  id: PaperId,
  version: Version,
  latestVersion: Version,
  idv: Idv,
  urls: PaperUrls,
  metadata: PaperMetadata,
  build: Schema.optionalKey(BuildInfo),
  inferred: Schema.optionalKey(Inferred),
}).annotate({
  identifier: "MetadataJson",
  description:
    "Metadata only: `/{idv}/metadata.json`. `build` and `inferred` are present once the tree is built; this endpoint never triggers a build",
});
export type MetadataJson = typeof MetadataJson.Type;

export interface OutlineSection {
  readonly id: string;
  readonly alias: string;
  readonly number?: string;
  readonly title: string;
  readonly tokens: number;
  readonly children: ReadonlyArray<OutlineSection>;
}

export const OutlineSection: Schema.Codec<OutlineSection> = Schema.Struct({
  id: Schema.String.annotate({ description: "LaTeXML id, e.g. `S3.SS2`" }),
  alias: Schema.String.annotate({ description: "Short alias, e.g. `S3.2`" }),
  number: Schema.optionalKey(Schema.String),
  title: Schema.String,
  tokens: Count.annotate({ description: "Approximate tokens of the section markdown" }),
  children: Schema.Array(Schema.suspend((): Schema.Codec<OutlineSection> => OutlineSection)),
}).annotate({ identifier: "OutlineSection", description: "Section entry in an outline" });

const OutlineFloat = Schema.Struct({
  id: Schema.String,
  number: Schema.optionalKey(Schema.String),
  caption: Schema.String,
}).annotate({ identifier: "OutlineFloat", description: "Figure or table entry in an outline" });

export const Outline = Schema.Struct({
  schema: SchemaVersion,
  id: PaperId,
  version: Version,
  idv: Idv,
  title: Schema.String,
  authors: Schema.Array(Schema.String),
  primaryCategory: Schema.String,
  submittedAt: Schema.String,
  inferred: Schema.Struct({
    status: InferredStatus,
    tldr: Schema.optionalKey(Schema.String),
    contributions: Schema.optionalKey(Schema.Array(Schema.String)),
    paperType: Schema.optionalKey(Schema.String),
  }),
  tokens: Tokens,
  abstract: Schema.String,
  sections: Schema.Array(OutlineSection),
  figures: Schema.Array(OutlineFloat),
  tables: Schema.Array(OutlineFloat),
  equations: Count,
  references: Count,
}).annotate({ identifier: "Outline", description: "Paper overview: `/{idv}/outline.json`" });
export type Outline = typeof Outline.Type;

export const ReferencesJson = Schema.Struct({
  schema: SchemaVersion,
  idv: Idv,
  references: Schema.Array(Reference),
}).annotate({
  identifier: "ReferencesJson",
  description: "Bibliography: `/{idv}/references.json`",
});
export type ReferencesJson = typeof ReferencesJson.Type;

const ReferencedBy = Schema.Array(Schema.String).annotate({
  description: "Ids of paragraphs that reference this node",
});

export const FigureJson = Schema.Struct({
  id: Schema.String,
  number: Schema.optionalKey(Schema.String),
  caption: Schema.String,
  images: Schema.Array(
    Schema.Struct({ url: Schema.String, alt: Schema.optionalKey(Schema.String) }),
  ),
  referencedBy: ReferencedBy,
}).annotate({ identifier: "FigureJson", description: "Figure: `/{idv}/figures/{anchor}.json`" });
export type FigureJson = typeof FigureJson.Type;

export const TableJson = Schema.Struct({
  id: Schema.String,
  number: Schema.optionalKey(Schema.String),
  caption: Schema.String,
  rows: Schema.Array(Schema.Array(Cell)),
  referencedBy: ReferencedBy,
}).annotate({ identifier: "TableJson", description: "Table with its cells" });
export type TableJson = typeof TableJson.Type;

export const FiguresJson = Schema.Struct({
  schema: SchemaVersion,
  idv: Idv,
  figures: Schema.Array(FigureJson),
  tables: Schema.Array(TableJson),
}).annotate({
  identifier: "FiguresJson",
  description: "Figures and tables: `/{idv}/figures.json`",
});
export type FiguresJson = typeof FiguresJson.Type;

const IsoDate = Schema.String.annotate({ description: "UTC date, `YYYY-MM-DD`" });

export const PaperSummary = Schema.Struct({
  id: PaperId,
  version: Version.annotate({ description: "Latest known version" }),
  submittedAt: Schema.String.annotate({ description: "v1 submission time, ISO 8601" }),
  updatedAt: Schema.String.annotate({
    description: "Submission time of the latest version, ISO 8601",
  }),
  title: Schema.String,
  authors: Schema.String.annotate({ description: "Author list as given by arXiv" }),
  abstract: Schema.String,
  categories: Schema.Array(Schema.String),
  primaryCategory: Schema.String,
  license: Schema.optionalKey(Schema.String),
  doi: Schema.optionalKey(Schema.String),
  journalRef: Schema.optionalKey(Schema.String),
  comments: Schema.optionalKey(Schema.String),
  withdrawn: Schema.Boolean.annotate({ description: "The latest version is a withdrawal" }),
}).annotate({ identifier: "PaperSummary", description: "One paper in a listing" });
export type PaperSummary = typeof PaperSummary.Type;

export const PapersJson = Schema.Struct({
  schema: SchemaVersion,
  from: IsoDate,
  to: IsoDate,
  category: Schema.optionalKey(Schema.String),
  coverage: Schema.Struct({
    from: IsoDate.annotate({
      description: "Earliest v1 submission date the listing is complete for",
    }),
  }),
  papers: Schema.Array(PaperSummary),
  next: Schema.optionalKey(
    Schema.String.annotate({ description: "Path of the next page; absent on the last page" }),
  ),
}).annotate({
  identifier: "PapersJson",
  description: "Papers first submitted between two dates, newest first: `/papers.json`",
});
export type PapersJson = typeof PapersJson.Type;

export const ErrorCode = Schema.Literals([
  "not-found",
  "invalid-id",
  "invalid-query",
  "no-html",
  "upstream",
  "build-failed",
  "rate-limited",
]).annotate({ identifier: "ErrorCode", description: "Machine-readable error code" });
export type ErrorCode = typeof ErrorCode.Type;

export const problemStatus: Record<ErrorCode, number> = {
  "invalid-id": 400,
  "invalid-query": 400,
  "not-found": 404,
  "no-html": 422,
  "rate-limited": 429,
  "build-failed": 500,
  upstream: 502,
};

export const Problem = Schema.Struct({
  type: Schema.String.annotate({ description: "`https://arxivv.org/errors/{code}`" }),
  title: Schema.String,
  status: Schema.Int,
  detail: Schema.optionalKey(Schema.String),
  instance: Schema.optionalKey(Schema.String),
  code: ErrorCode,
}).annotate({ identifier: "Problem", description: "RFC 9457 problem details" });
export type Problem = typeof Problem.Type;
