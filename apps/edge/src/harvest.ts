import { Arxiv } from "@arxivv/arxiv";
import { Db } from "@arxivv/db";
import { PaperId } from "@arxivv/schema";
import { Array as Arr, DateTime, Effect, Exit } from "effect";
import { cacheTag } from "./http/headers.ts";

export const MAX_PAGES = 50;
const PURGE_BATCH = 30;

/** Purge unversioned responses by `Cache-Tag` through the Workers Cache API, when present. */
export const purgeTags = Effect.fn("purgeTags")(function* (
  ctx: ExecutionContext,
  tags: ReadonlyArray<string>,
) {
  if (tags.length === 0) return;
  const cache = ctx.cache;
  if (cache === undefined) {
    yield* Effect.logWarning("Workers Cache API unavailable; skipping purge", {
      tags: tags.length,
    });
    return;
  }
  for (const batch of Arr.chunksOf(tags, PURGE_BATCH)) {
    const result = yield* Effect.tryPromise(() => cache.purge({ tags: [...batch] })).pipe(
      Effect.catch((cause) =>
        Effect.succeed({ success: false, errors: [{ code: 0, message: String(cause) }] }),
      ),
    );
    if (!result.success) yield* Effect.logError("Cache purge failed", result.errors);
  }
});

/** Daily OAI-PMH metadata harvest of yesterday (§8, decision 24). */
export const harvest = Effect.fn("harvest")(function* (
  scheduledTime: number,
  ctx: ExecutionContext,
) {
  const day = DateTime.formatIsoDate(
    DateTime.subtract(DateTime.makeUnsafe(scheduledTime), { days: 1 }),
  );
  const db = yield* Db;
  const arxiv = yield* Arxiv;
  const run = yield* db.recordHarvestRun({ fromDate: day, untilDate: day });
  let records = 0;
  let failed = 0;
  let pages = 0;
  const updated = new Set<string>();

  const exit = yield* Effect.gen(function* () {
    let token: string | undefined;
    do {
      const page = yield* arxiv.oaiListRecords(
        token === undefined ? { from: day, until: day } : { from: day, resumptionToken: token },
      );
      pages++;
      for (const record of page.records) {
        const result = yield* db.upsertFromOai(record).pipe(Effect.option);
        if (result._tag === "None") {
          failed++;
          continue;
        }
        records++;
        const versions = new Set(record.versions.map((v) => v.version)).size;
        const { newVersions } = result.value;
        if (newVersions.length > 0 && newVersions.length < versions) updated.add(record.id);
      }
      token = page.resumptionToken;
    } while (token !== undefined && pages < MAX_PAGES);
    if (token !== undefined) {
      yield* Effect.logWarning("Harvest stopped at the page limit", { day, pages: MAX_PAGES });
    }
  }).pipe(Effect.exit);

  yield* purgeTags(
    ctx,
    [...updated].map((id) => cacheTag(PaperId.make(id))),
  );
  yield* Effect.annotateCurrentSpan({
    "harvest.day": day,
    "harvest.pages": pages,
    "harvest.records": records,
    "harvest.failed": failed,
    "harvest.updated": updated.size,
  });
  yield* db.finishHarvestRun(
    run.id,
    Exit.isSuccess(exit)
      ? { records, status: "ok" }
      : { records, status: "failed", error: String(Exit.isFailure(exit) ? exit.cause : "") },
  );
  yield* Effect.logInfo("Harvest finished", { day, pages, records, failed, updated: updated.size });
});
