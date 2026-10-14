import { Schema } from "effect";
import { Version } from "./ids.ts";

export const OaiVersion = Schema.Struct({
  version: Version,
  submittedAt: Schema.String.annotate({ description: "ISO 8601 timestamp" }),
  sourceType: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "OaiVersion", description: "One version entry from arXivRaw" });
export type OaiVersion = typeof OaiVersion.Type;

export const PaperMetadata = Schema.Struct({
  title: Schema.String,
  authors: Schema.String.annotate({ description: "Author list as given by arXiv" }),
  abstract: Schema.String,
  categories: Schema.Array(Schema.String),
  primaryCategory: Schema.String,
  license: Schema.optionalKey(Schema.String),
  doi: Schema.optionalKey(Schema.String),
  journalRef: Schema.optionalKey(Schema.String),
  comments: Schema.optionalKey(Schema.String),
  reportNo: Schema.optionalKey(Schema.String),
  versions: Schema.Array(OaiVersion),
}).annotate({ identifier: "PaperMetadata", description: "Paper metadata from arXivRaw" });
export type PaperMetadata = typeof PaperMetadata.Type;
