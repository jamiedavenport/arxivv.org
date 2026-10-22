import { Arxiv } from "@arxivv/arxiv";
import { Db } from "@arxivv/db";
import { PaperId } from "@arxivv/schema";
import { Array as Arr, DateTime, Effect, Exit } from "effect";
import { cacheTag } from "./http/headers.ts";

export const MAX_PAGES = 50;
const PURGE_BATCH = 30;

/** Cron schedules; keep in sync with `crons` in `packages/infra/alchemy.run.ts`. */
export const DAILY_CRON = "0 4 * * *";
export const BACKFILL_CRON = "5 * * * *";

/** First day of harvested metadata; `/papers.json` is complete from here (decision 55). */
export const COVERAGE_FROM = "2026-07-24";

/** Days per backfill run; a day takes under a minute, well inside the hourly cron limits. */
export const BACKFILL_DAYS = 5;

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

/** OAI-PMH metadata harvest of one UTC datestamp day (§8, decision 24). */
export const harvestDay = Effect.fn("harvestDay")(function* (day: string, ctx: ExecutionContext) {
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
      const results = yield* db.upsertManyFromOai(page.records);
      records += results.length;
      failed += page.records.length - results.length;
      const versions = new Map(
        page.records.map((r) => [r.id, new Set(r.versions.map((v) => v.version)).size]),
      );
      for (const { id, newVersions } of results) {
        if (newVersions.length > 0 && newVersions.length < (versions.get(id) ?? 0)) {
          updated.add(id);
        }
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

const daysBefore = (scheduledTime: number, days: number) =>
  DateTime.formatIsoDate(DateTime.subtract(DateTime.makeUnsafe(scheduledTime), { days }));

/**
 * Harvest the newest `BACKFILL_DAYS` days since `COVERAGE_FROM` without a complete run: yesterday
 * just after midnight, then missed or older days (decisions 55, 56).
 */
export const backfill = Effect.fn("backfill")(function* (
  scheduledTime: number,
  ctx: ExecutionContext,
) {
  const done = new Set(yield* Db.use((db) => db.completedHarvestDays(COVERAGE_FROM)));
  const missing: Array<string> = [];
  for (let days = 1; missing.length < BACKFILL_DAYS; days++) {
    const day = daysBefore(scheduledTime, days);
    if (day < COVERAGE_FROM) break;
    if (!done.has(day)) missing.push(day);
  }
  yield* Effect.forEach(missing, (day) => harvestDay(day, ctx), { discard: true });
});

/** The daily run takes today, which holds last night's announcement; the backfill the rest. */
export const scheduled = (controller: ScheduledController, ctx: ExecutionContext) =>
  controller.cron === BACKFILL_CRON
    ? backfill(controller.scheduledTime, ctx)
    : harvestDay(daysBefore(controller.scheduledTime, 0), ctx);
