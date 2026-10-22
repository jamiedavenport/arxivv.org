import { ErrorCode, problemStatus, type Problem } from "@arxivv/schema";
import { Schema } from "effect";

const TITLES: Record<ErrorCode, string> = {
  "invalid-id": "Invalid paper ID",
  "invalid-query": "Invalid query",
  "not-found": "Not found",
  "no-html": "arXiv has no HTML for this version",
  "rate-limited": "Rate limit exceeded",
  "build-failed": "Tree build failed",
  upstream: "Upstream error",
};

export class ApiError extends Schema.TaggedError<ApiError>()("ApiError", {
  code: ErrorCode,
  detail: Schema.String,
}) {}

export const problem = (code: ErrorCode, detail?: string, instance?: string): Problem => ({
  type: `https://arxivv.org/errors/${code}`,
  title: TITLES[code],
  status: problemStatus[code],
  ...(detail === undefined ? {} : { detail }),
  ...(instance === undefined ? {} : { instance }),
  code,
});

export const problemResponse = (value: Problem, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(value), {
    status: value.status,
    headers: { "Content-Type": "application/problem+json", ...headers },
  });
