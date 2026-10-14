import { Schema } from "effect";
import { Idv } from "./ids.ts";
import { Quality } from "./quality.ts";
import { Document } from "./tree.ts";

export const SCHEMA_VERSION = 1 as const;

export const SchemaVersion = Schema.Literal(SCHEMA_VERSION).annotate({
  description: "Major schema version",
});

export const TreeSource = Schema.Literals(["arxiv-html", "latexml-oxide"]);
export type TreeSource = typeof TreeSource.Type;

export const StoredTree = Schema.Struct({
  schema: SchemaVersion,
  idv: Idv,
  builder: Schema.String.annotate({ description: "@arxivv/tree version" }),
  source: TreeSource,
  builtAt: Schema.String.annotate({ description: "ISO 8601 timestamp" }),
  quality: Quality,
  document: Document,
}).annotate({ identifier: "StoredTree", description: "Contents of `tree.json` in R2" });
export type StoredTree = typeof StoredTree.Type;

export const PaperType = Schema.Literals([
  "method",
  "benchmark",
  "survey",
  "theory",
  "position",
  "dataset",
  "other",
]);
export type PaperType = typeof PaperType.Type;

const Strings = Schema.Array(Schema.String);

export const InferredFields = Schema.Struct({
  tldr: Schema.String.annotate({ description: "One-sentence summary" }),
  contributions: Strings.annotate({ description: "Main contributions claimed by the paper" }),
  paperType: PaperType,
  entities: Schema.Struct({
    tasks: Strings,
    methods: Strings,
    datasets: Strings,
    metrics: Strings,
    models: Strings,
  }),
  results: Schema.Array(
    Schema.Struct({
      benchmark: Schema.String,
      metric: Schema.String,
      value: Schema.String,
      baseline: Schema.optionalKey(Schema.String),
      note: Schema.optionalKey(Schema.String),
    }),
  ),
  artifacts: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["code", "data", "model", "project", "other"]),
      url: Schema.String,
      note: Schema.optionalKey(Schema.String),
    }),
  ),
}).annotate({
  identifier: "InferredFields",
  description: "Metadata inferred from the paper text by an LLM",
});
export type InferredFields = typeof InferredFields.Type;

export const InferredStatus = Schema.Literals(["pending", "failed", "ready"]);
export type InferredStatus = typeof InferredStatus.Type;

export const Inferred = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending"), queuedAt: Schema.String }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    error: Schema.String,
    failedAt: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    models: Schema.Array(
      Schema.Struct({
        model: Schema.String,
        fields: Strings.annotate({ description: "`InferredFields` keys produced by this model" }),
      }),
    ).annotate({ description: "Which model produced which fields" }),
    promptVersion: Schema.String,
    generatedAt: Schema.String,
    fields: InferredFields,
  }),
]).annotate({
  identifier: "Inferred",
  description: "Enrichment state and, when ready, the inferred fields (`inferred.json` in R2)",
});
export type Inferred = typeof Inferred.Type;
