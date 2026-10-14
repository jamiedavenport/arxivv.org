import { Arxiv, type ArxivRecord } from "@arxivv/arxiv";
import { Db, type DbError, type PaperRow, type PaperVersionRow } from "@arxivv/db";
import {
  formatIdv,
  parsePaperRef,
  Problem,
  StoredTree,
  type Idv,
  type Inferred,
  type PaperId,
  type PaperMetadata,
  type Version,
} from "@arxivv/schema";
import { Clock, Context, DateTime, Effect, Layer, Option, Schema } from "effect";
import { ApiError } from "../http/problems.ts";
import { Storage, type StorageError } from "./storage.ts";

export interface Resolved {
  readonly id: PaperId;
  readonly version: Version;
  readonly idv: Idv;
  readonly versioned: boolean;
  readonly latestVersion: Version;
  readonly metadata: PaperMetadata;
  readonly submittedAt: string;
}

export const dbFailure = (error: DbError) =>
  new ApiError({ code: "upstream", detail: `Database error (${error.operation})` });

export const storageFailure = (error: StorageError) =>
  new ApiError({ code: "build-failed", detail: `Storage error (${error.operation} ${error.key})` });

/** Mints a `traceparent` for the current span so a Durable Object can continue the trace. */
export const traceparent = Effect.map(Effect.option(Effect.currentSpan), (span) =>
  Option.match(span, {
    onNone: (): Record<string, string> => ({}),
    onSome: (s) => ({ traceparent: `00-${s.traceId}-${s.spanId}-01` }),
  }),
);

const decodeTree = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredTree));
const decodeProblem = Schema.decodeUnknownEffect(Schema.fromJsonString(Problem));

/** Client for the `PaperBuilder` Durable Object (one instance per idv; it coalesces builds). */
export class Builder extends Context.Service<
  Builder,
  { build(idv: Idv): Effect.Effect<StoredTree, ApiError> }
>()("arxivv-edge/Builder") {
  static readonly layer = (namespace: DurableObjectNamespace) =>
    Layer.succeed(
      Builder,
      Builder.of({
        build: Effect.fn("Builder.build")(function* (idv: Idv) {
          const headers = yield* traceparent;
          const response = yield* Effect.tryPromise({
            try: async () => {
              const res = await namespace
                .getByName(idv)
                .fetch(`https://do/build?idv=${encodeURIComponent(idv)}`, {
                  method: "POST",
                  headers,
                });
              return { ok: res.ok, status: res.status, body: await res.text() };
            },
            catch: (cause) =>
              new ApiError({
                code: "build-failed",
                detail: `PaperBuilder unreachable: ${String(cause)}`,
              }),
          });
          if (response.ok) {
            return yield* decodeTree(response.body).pipe(
              Effect.mapError(
                () => new ApiError({ code: "build-failed", detail: "Invalid tree from builder" }),
              ),
            );
          }
          const failure = yield* decodeProblem(response.body).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          return yield* new ApiError({
            code: failure?.code ?? "build-failed",
            detail: failure?.detail ?? `PaperBuilder responded ${response.status}`,
          });
        }),
      }),
    );
}

export const toMetadata = (
  paper: PaperRow,
  versions: ReadonlyArray<PaperVersionRow>,
): PaperMetadata => ({
  title: paper.title,
  authors: paper.authors,
  abstract: paper.abstract,
  categories: paper.categories,
  primaryCategory: paper.primaryCategory,
  ...(paper.license === null ? {} : { license: paper.license }),
  ...(paper.doi === null ? {} : { doi: paper.doi }),
  ...(paper.journalRef === null ? {} : { journalRef: paper.journalRef }),
  ...(paper.comments === null ? {} : { comments: paper.comments }),
  ...(paper.reportNo === null ? {} : { reportNo: paper.reportNo }),
  versions: versions.map((v) => ({
    version: v.version,
    submittedAt: v.submittedAt.toISOString(),
    ...(v.sourceType === null ? {} : { sourceType: v.sourceType }),
  })),
});

const fetchRecord = Effect.fn("Paper.fetchRecord")(function* (id: PaperId) {
  const record: ArxivRecord = yield* (yield* Arxiv).oaiGetRecord(id).pipe(
    Effect.catchTags({
      ArxivHttpError: (e) =>
        Effect.fail(
          e.status === 404
            ? new ApiError({ code: "not-found", detail: `arXiv has no paper ${id}` })
            : new ApiError({ code: "upstream", detail: `arXiv OAI-PMH responded ${e.status}` }),
        ),
      ArxivRateLimited: () =>
        Effect.fail(new ApiError({ code: "upstream", detail: "arXiv OAI-PMH rate limited us" })),
      ArxivParseError: () =>
        Effect.fail(new ApiError({ code: "upstream", detail: "Unreadable OAI-PMH response" })),
    }),
  );
  const { latestVersion } = yield* (yield* Db)
    .upsertFromOai(record)
    .pipe(Effect.mapError(dbFailure));
  yield* (yield* Storage)
    .putOaiRecord(formatIdv(id, latestVersion), record)
    .pipe(Effect.catch((e) => Effect.logWarning("raw/oai.json write failed", e.operation, e.key)));
});

/** §7: parse the ref, resolve the version (Db, then OAI-PMH), and load the metadata. */
export const resolvePaper = Effect.fn("Paper.resolve")(function* (input: string) {
  const ref = parsePaperRef(input);
  if (ref === undefined) {
    return yield* new ApiError({ code: "invalid-id", detail: `Not an arXiv identifier: ${input}` });
  }
  const db = yield* Db;
  const load = Effect.gen(function* () {
    const paper = yield* db.getPaper(ref.id);
    const versions = paper === undefined ? [] : yield* db.listVersions(ref.id);
    return { paper, versions };
  }).pipe(Effect.mapError(dbFailure));
  let { paper, versions } = yield* load;
  const known = (v: number | undefined) =>
    paper !== undefined && (v === undefined || versions.some((row) => row.version === v));
  if (!known(ref.version)) {
    yield* fetchRecord(ref.id);
    ({ paper, versions } = yield* load);
  }
  if (paper === undefined) {
    return yield* new ApiError({ code: "not-found", detail: `Unknown paper ${ref.id}` });
  }
  const version = ref.version ?? paper.latestVersion;
  const row = versions.find((v) => v.version === version);
  if (row === undefined) {
    return yield* new ApiError({
      code: "not-found",
      detail: `${ref.id} has no version ${version} (latest is v${paper.latestVersion})`,
    });
  }
  return {
    id: ref.id,
    version,
    idv: formatIdv(ref.id, version),
    versioned: ref.version !== undefined,
    latestVersion: paper.latestVersion,
    metadata: toMetadata(paper, versions),
    submittedAt: row.submittedAt.toISOString(),
  } satisfies Resolved;
});

/** `tree.json` from R2, or a build through the `PaperBuilder` Durable Object. */
export const loadTree = Effect.fn("Paper.tree")(function* (idv: Idv) {
  const stored = yield* (yield* Storage).getTree(idv).pipe(Effect.mapError(storageFailure));
  if (stored !== undefined) return { tree: stored, cache: "hit" as const };
  return { tree: yield* (yield* Builder).build(idv), cache: "miss" as const };
});

export const peekTree = (idv: Idv) =>
  Storage.use((storage) => storage.getTree(idv)).pipe(Effect.mapError(storageFailure));

/** `inferred.json` (pending when absent), polled once a second for up to `wait` seconds. */
export const loadInferred = Effect.fn("Paper.inferred")(function* (
  idv: Idv,
  queuedAt: string,
  wait?: number,
) {
  const storage = yield* Storage;
  const read = storage.getInferred(idv).pipe(
    Effect.mapError(storageFailure),
    Effect.map((inferred): Inferred => inferred ?? { status: "pending", queuedAt }),
  );
  let inferred = yield* read;
  const deadline = (yield* Clock.currentTimeMillis) + (wait ?? 0) * 1000;
  while (inferred.status === "pending" && (yield* Clock.currentTimeMillis) + 1000 <= deadline) {
    yield* Effect.sleep("1 second");
    inferred = yield* read;
  }
  return inferred;
});

export const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
