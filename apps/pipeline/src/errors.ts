import type { ArxivHttpError, ArxivNoHtml, ArxivParseError, ArxivRateLimited } from "@arxivv/arxiv";
import type { DbError } from "@arxivv/db";
import { Schema } from "effect";
import type { ClaudeError } from "./claude/client.ts";
import type { StorageError } from "./storage.ts";

export class MissingObject extends Schema.TaggedError<MissingObject>()("MissingObject", {
  key: Schema.String,
}) {}

export class InvalidObject extends Schema.TaggedError<InvalidObject>()("InvalidObject", {
  key: Schema.String,
  detail: Schema.String,
}) {}

export const absurd = (value: never): never => {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
};

export type JobError =
  | ArxivHttpError
  | ArxivNoHtml
  | ArxivParseError
  | ArxivRateLimited
  | ClaudeError
  | DbError
  | InvalidObject
  | MissingObject
  | StorageError;

/** Transient failures worth redelivering; everything else is acked and recorded. */
export const isRetryable = (error: JobError): boolean => {
  switch (error._tag) {
    case "ArxivRateLimited":
    case "DbError":
    case "StorageError":
      return true;
    case "ArxivHttpError":
      return error.status === 0 || error.status === 429 || error.status >= 500;
    case "ClaudeError":
      return error.retryable;
    case "ArxivNoHtml":
    case "ArxivParseError":
    case "InvalidObject":
    case "MissingObject":
      return false;
    default:
      return absurd(error);
  }
};

export const describe = (error: JobError): string => {
  switch (error._tag) {
    case "ClaudeError":
      return `${error.model} ${error.reason}${error.status === undefined ? "" : ` ${error.status}`}: ${error.detail}`;
    case "MissingObject":
      return `missing ${error.key}`;
    case "InvalidObject":
      return `invalid ${error.key}: ${error.detail}`;
    case "ArxivHttpError":
    case "ArxivNoHtml":
    case "ArxivParseError":
    case "ArxivRateLimited":
    case "DbError":
    case "StorageError":
      return `${error._tag}: ${error.message}`;
    default:
      return absurd(error);
  }
};

/** Redelivery delay: 30 s, 60 s, 120 s, 240 s, then 300 s. */
export const retryDelaySeconds = (attempts: number): number => Math.min(300, 15 * 2 ** attempts);
