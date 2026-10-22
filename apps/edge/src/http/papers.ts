import { isWithdrawn } from "@arxivv/arxiv";
import { Db, type PaperListRow } from "@arxivv/db";
import { PaperId, SCHEMA_VERSION, type PapersJson, type PaperSummary } from "@arxivv/schema";
import { DateTime, Effect, Option } from "effect";
import { COVERAGE_FROM } from "../harvest.ts";
import { dbFailure } from "../services/paper.ts";
import { ApiError } from "./problems.ts";

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;
const CACHE_CONTROL = "public, max-age=600";

const invalid = (detail: string) => new ApiError({ code: "invalid-query", detail });

const parseDate = (name: string, value: string | null) =>
  Option.fromNullishOr(value).pipe(
    Option.filter((s) => /^\d{4}-\d{2}-\d{2}$/u.test(s)),
    Option.flatMap((s) => DateTime.make(`${s}T00:00:00Z`)),
    Option.filter((date) => DateTime.formatIsoDate(date) === value),
    Effect.fromOption,
    Effect.mapError(() => invalid(`${name} must be a date as YYYY-MM-DD`)),
  );

const parseLimit = (value: string | null) => {
  if (value === null) return Effect.succeed(DEFAULT_LIMIT);
  const limit = Number(value);
  return /^\d+$/u.test(value) && limit >= 1 && limit <= MAX_LIMIT
    ? Effect.succeed(limit)
    : Effect.fail(invalid(`limit must be an integer from 1 to ${MAX_LIMIT}`));
};

/** Cursor `<v1 submittedAt ISO>_<id>`: the last row of the previous page. */
const parseCursor = (value: string | null) => {
  if (value === null) return Effect.succeed(undefined);
  const at = value.indexOf("_");
  const submittedAt = new Date(value.slice(0, at));
  return at > 0 && !Number.isNaN(submittedAt.getTime())
    ? Effect.succeed({ submittedAt, id: value.slice(at + 1) })
    : Effect.fail(invalid("cursor is not one returned in `next`"));
};

const summary = (row: PaperListRow): PaperSummary => ({
  id: PaperId.make(row.id),
  version: row.latestVersion,
  submittedAt: row.submittedAt.toISOString(),
  updatedAt: row.latest.submittedAt.toISOString(),
  title: row.title,
  authors: row.authors,
  abstract: row.abstract,
  categories: row.categories,
  primaryCategory: row.primaryCategory,
  ...(row.license === null ? {} : { license: row.license }),
  ...(row.doi === null ? {} : { doi: row.doi }),
  ...(row.journalRef === null ? {} : { journalRef: row.journalRef }),
  ...(row.comments === null ? {} : { comments: row.comments }),
  withdrawn: isWithdrawn(row.latest),
});

/** `GET /papers.json?from=&to=`: papers first submitted between two UTC dates, newest first. */
export const listPapers = Effect.fn("Papers.list")(function* (url: URL) {
  const params = url.searchParams;
  const from = yield* parseDate("from", params.get("from"));
  const to = yield* parseDate("to", params.get("to"));
  if (DateTime.isGreaterThan(from, to)) return yield* invalid("from must not be after to");
  const limit = yield* parseLimit(params.get("limit"));
  const after = yield* parseCursor(params.get("cursor"));
  const category = params.get("category")?.trim() || undefined;

  const rows = yield* Db.use((db) =>
    db.listPapers({
      from: DateTime.toDate(from),
      until: DateTime.toDate(DateTime.add(to, { days: 1 })),
      category,
      limit: limit + 1,
      after,
    }),
  ).pipe(Effect.mapError(dbFailure));

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const next =
    rows.length > limit && last !== undefined
      ? new URLSearchParams({
          from: DateTime.formatIsoDate(from),
          to: DateTime.formatIsoDate(to),
          ...(category === undefined ? {} : { category }),
          ...(params.has("limit") ? { limit: String(limit) } : {}),
          cursor: `${last.submittedAt.toISOString()}_${last.id}`,
        })
      : undefined;
  const body: PapersJson = {
    schema: SCHEMA_VERSION,
    from: DateTime.formatIsoDate(from),
    to: DateTime.formatIsoDate(to),
    ...(category === undefined ? {} : { category }),
    coverage: { from: COVERAGE_FROM },
    papers: page.map(summary),
    ...(next === undefined ? {} : { next: `/papers.json?${next.toString()}` }),
  };
  return Response.json(body, {
    headers: { "X-Arxivv-Schema": String(SCHEMA_VERSION), "Cache-Control": CACHE_CONTROL },
  });
});
