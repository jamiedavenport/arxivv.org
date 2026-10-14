import { Schema } from "effect";

export class ArxivHttpError extends Schema.TaggedError<ArxivHttpError>()("ArxivHttpError", {
  url: Schema.String,
  status: Schema.Number,
  detail: Schema.optional(Schema.String),
}) {}

export class ArxivNoHtml extends Schema.TaggedError<ArxivNoHtml>()("ArxivNoHtml", {
  idv: Schema.String,
}) {}

export class ArxivParseError extends Schema.TaggedError<ArxivParseError>()("ArxivParseError", {
  what: Schema.String,
  cause: Schema.Defect(),
}) {}

export class ArxivRateLimited extends Schema.TaggedError<ArxivRateLimited>()("ArxivRateLimited", {
  url: Schema.String,
  retryAfterSeconds: Schema.optional(Schema.Number),
}) {}
