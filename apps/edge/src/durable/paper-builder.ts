import { Arxiv } from "@arxivv/arxiv";
import { Db, type DbError } from "@arxivv/db";
import type { EdgeEnv } from "@arxivv/infra/env";
import { Idv, splitIdv, type StoredTree } from "@arxivv/schema";
import { BUILDER_VERSION, buildTree, scoreQuality } from "@arxivv/tree";
import { DurableObject } from "cloudflare:workers";
import { Cause, Effect, Exit, Option, Schema, Tracer } from "effect";
import { ApiError, problem } from "../http/problems.ts";
import { flush, getRuntime } from "../runtime.ts";
import { Jobs } from "../services/jobs.ts";
import { nowIso, storageFailure } from "../services/paper.ts";
import { Storage } from "../services/storage.ts";

export const FALLBACK_THRESHOLD = 0.8;

const bestEffort = (what: string) => (effect: Effect.Effect<void, DbError>) =>
  effect.pipe(Effect.catch((e) => Effect.logWarning(`${what} failed`, e.operation)));

/** §7 build: arXiv HTML → R2 raw → tree → quality → R2 tree.json + inferred.json → Db → jobs. */
export const buildPaper = Effect.fn("PaperBuilder.build")(function* (idv: Idv) {
  const { id, version } = splitIdv(idv);
  yield* Effect.annotateCurrentSpan({ "arxiv.id": id, "arxiv.version": version });
  const storage = yield* Storage;
  const existing = yield* storage.getTree(idv).pipe(Effect.mapError(storageFailure));
  if (existing !== undefined) return existing;
  const db = yield* Db;
  yield* db.markTreeStatus(id, version, "building").pipe(bestEffort("markTreeStatus"));
  const built = yield* Effect.gen(function* () {
    const html = yield* (yield* Arxiv).fetchHtml(idv).pipe(
      Effect.catchTags({
        ArxivNoHtml: () =>
          Effect.fail(new ApiError({ code: "no-html", detail: `arXiv has no HTML for ${idv}` })),
        ArxivHttpError: (e) =>
          Effect.fail(new ApiError({ code: "upstream", detail: `arXiv responded ${e.status}` })),
        ArxivRateLimited: () =>
          Effect.fail(new ApiError({ code: "upstream", detail: "arXiv rate limited us" })),
      }),
    );
    yield* storage.putHtml(idv, html).pipe(Effect.mapError(storageFailure));
    const { document, stats } = buildTree(html, { idv });
    const quality = scoreQuality(stats);
    yield* Effect.annotateCurrentSpan({
      "arxivv.quality": quality.score,
      "arxivv.source": "arxiv-html",
    });
    if (quality.score < FALLBACK_THRESHOLD) {
      yield* Effect.annotateCurrentSpan("arxivv.fallback", "unavailable");
      yield* Effect.logWarning("Low quality; LaTeXML fallback unavailable (decision 39)", {
        idv,
        score: quality.score,
      });
    }
    const builtAt = yield* nowIso;
    const tree: StoredTree = {
      schema: 1,
      idv,
      builder: BUILDER_VERSION,
      source: "arxiv-html",
      builtAt,
      quality,
      document,
    };
    yield* storage.putInferred(idv, { status: "pending", queuedAt: builtAt });
    yield* storage.putTree(tree);
    return tree;
  }).pipe(
    Effect.mapError((e) => (e._tag === "StorageError" ? storageFailure(e) : e)),
    Effect.tapError(() =>
      db.markTreeStatus(id, version, "failed").pipe(bestEffort("markTreeStatus")),
    ),
  );
  yield* db
    .markTreeStatus(id, version, "ready", {
      builder: built.builder,
      source: built.source,
      quality: built.quality.score,
    })
    .pipe(bestEffort("markTreeStatus"));
  yield* db.markInferredStatus(id, version, "pending").pipe(bestEffort("markInferredStatus"));
  yield* (yield* Jobs)
    .send([
      { type: "mirror-assets", idv },
      { type: "enrich", idv },
    ])
    .pipe(Effect.catch((e) => Effect.logError("Enqueue failed", e.cause)));
  return built;
});

const parentSpan = (header: string | null) => {
  const [, traceId, spanId] = header?.split("-") ?? [];
  return traceId === undefined || spanId === undefined
    ? undefined
    : Tracer.externalSpan({ traceId, spanId, sampled: true });
};

interface Outcome {
  readonly status: number;
  readonly body: string;
}

const isIdv = Schema.is(Idv);

/** One instance per paper version; concurrent `/build` requests share one in-flight build. */
export class PaperBuilder extends DurableObject<EdgeEnv> {
  #inflight: Promise<Outcome> | undefined;

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const idv = url.searchParams.get("idv") ?? "";
    if (url.pathname !== "/build" || !isIdv(idv)) {
      return Response.json(problem("not-found", "Unknown PaperBuilder request"), { status: 404 });
    }
    this.#inflight ??= this.#build(idv, request.headers.get("traceparent")).finally(() => {
      this.#inflight = undefined;
    });
    const { status, body } = await this.#inflight;
    return new Response(body, {
      status,
      headers: { "Content-Type": status === 200 ? "application/json" : "application/problem+json" },
    });
  }

  async #build(idv: Idv, traceparent: string | null): Promise<Outcome> {
    const parent = parentSpan(traceparent);
    const program =
      parent === undefined ? buildPaper(idv) : buildPaper(idv).pipe(Effect.withParentSpan(parent));
    const exit = await getRuntime(this.env).runPromiseExit(program);
    this.ctx.waitUntil(flush(this.env));
    if (Exit.isSuccess(exit)) return { status: 200, body: JSON.stringify(exit.value) };
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag !== "ApiError") {
      console.error("PaperBuilder failed", idv, Cause.pretty(exit.cause));
    }
    const value =
      error?._tag === "ApiError"
        ? problem(error.code, error.detail)
        : problem("build-failed", "Unexpected build error");
    return { status: value.status, body: JSON.stringify(value) };
  }
}
