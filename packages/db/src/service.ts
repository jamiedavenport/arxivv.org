import { and, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Config, Context, DateTime, Effect, Layer, Redacted } from "effect";
import { Client } from "pg";
import { DbError } from "./errors.ts";
import {
  harvestRuns,
  papers,
  paperVersions,
  type HarvestRunRow,
  type HarvestStatus,
  type PaperRow,
  type PaperVersionRow,
} from "./schema.ts";

export type Database = PgDatabase<PgQueryResultHKT>;

export type Run = <A>(
  operation: string,
  f: (db: Database) => Promise<A>,
) => Effect.Effect<A, DbError>;

export type OaiVersion = {
  readonly version: number;
  readonly submittedAt: Date;
  readonly sourceType?: string | undefined;
  readonly size?: string | undefined;
};

export type OaiRecord = {
  readonly id: string;
  readonly title: string;
  readonly authors: string;
  readonly abstract: string;
  readonly categories: ReadonlyArray<string>;
  readonly license?: string | undefined;
  readonly doi?: string | undefined;
  readonly journalRef?: string | undefined;
  readonly comments?: string | undefined;
  readonly reportNo?: string | undefined;
  readonly submitter?: string | undefined;
  readonly versions: ReadonlyArray<OaiVersion>;
};

export type UpsertResult = { readonly latestVersion: number; readonly newVersions: number[] };

export type TreeInfo = {
  readonly builder?: string | undefined;
  readonly source?: string | undefined;
  readonly quality?: number | undefined;
};

export type InferredInfo = {
  readonly model?: string | undefined;
  readonly prompt?: string | undefined;
};

export type HarvestRunStart = {
  readonly fromDate: string;
  readonly untilDate: string;
};

export type HarvestRunFinish = {
  readonly records: number;
  readonly status: Exclude<HarvestStatus, "running">;
  readonly error?: string | undefined;
};

export class Db extends Context.Service<
  Db,
  {
    getPaper(id: string): Effect.Effect<PaperRow | undefined, DbError>;
    getLatestVersion(id: string): Effect.Effect<number | undefined, DbError>;
    listVersions(id: string): Effect.Effect<PaperVersionRow[], DbError>;
    upsertFromOai(record: OaiRecord): Effect.Effect<UpsertResult, DbError>;
    markTreeStatus(
      id: string,
      version: number,
      status: "building" | "ready" | "failed",
      info?: TreeInfo,
    ): Effect.Effect<void, DbError>;
    markInferredStatus(
      id: string,
      version: number,
      status: "pending" | "ready" | "failed",
      info?: InferredInfo,
    ): Effect.Effect<void, DbError>;
    recordHarvestRun(run: HarvestRunStart): Effect.Effect<HarvestRunRow, DbError>;
    finishHarvestRun(
      id: number,
      result: HarvestRunFinish,
    ): Effect.Effect<HarvestRunRow | undefined, DbError>;
  }
>()("@arxivv/db/Db") {
  static readonly make = (run: Run): Db["Service"] =>
    Db.of({
      getPaper: Effect.fn("Db.getPaper")(function* (id: string) {
        const rows = yield* run("getPaper", (db) =>
          db.select().from(papers).where(eq(papers.id, id)).limit(1),
        );
        return rows[0];
      }),

      getLatestVersion: Effect.fn("Db.getLatestVersion")(function* (id: string) {
        const rows = yield* run("getLatestVersion", (db) =>
          db
            .select({ latestVersion: papers.latestVersion })
            .from(papers)
            .where(eq(papers.id, id))
            .limit(1),
        );
        return rows[0]?.latestVersion;
      }),

      listVersions: Effect.fn("Db.listVersions")((id: string) =>
        run("listVersions", (db) =>
          db
            .select()
            .from(paperVersions)
            .where(eq(paperVersions.id, id))
            .orderBy(asc(paperVersions.version)),
        ),
      ),

      upsertFromOai: Effect.fn("Db.upsertFromOai")(function* (record: OaiRecord) {
        const primaryCategory = record.categories[0];
        if (record.versions.length === 0 || primaryCategory === undefined) {
          return yield* new DbError({
            operation: "upsertFromOai",
            cause: new Error(`OAI record ${record.id} has no versions or no categories`),
          });
        }
        const now = yield* DateTime.nowAsDate;
        return yield* run("upsertFromOai", (db) =>
          db.transaction(async (tx) => {
            const existing = new Set(
              (
                await tx
                  .select({ version: paperVersions.version })
                  .from(paperVersions)
                  .where(eq(paperVersions.id, record.id))
              ).map((row) => row.version),
            );
            const latestVersion = Math.max(...existing, ...record.versions.map((v) => v.version));
            const fields = {
              latestVersion,
              title: record.title,
              authors: record.authors,
              abstract: record.abstract,
              categories: [...record.categories],
              primaryCategory,
              license: record.license ?? null,
              doi: record.doi ?? null,
              journalRef: record.journalRef ?? null,
              comments: record.comments ?? null,
              reportNo: record.reportNo ?? null,
              submitter: record.submitter ?? null,
              updatedAt: now,
            };
            await tx
              .insert(papers)
              .values({ id: record.id, harvestedAt: now, ...fields })
              .onConflictDoUpdate({ target: papers.id, set: fields });
            await tx
              .insert(paperVersions)
              .values(
                record.versions.map((v) => ({
                  id: record.id,
                  version: v.version,
                  submittedAt: v.submittedAt,
                  sourceType: v.sourceType ?? null,
                  size: v.size ?? null,
                })),
              )
              .onConflictDoUpdate({
                target: [paperVersions.id, paperVersions.version],
                set: {
                  submittedAt: sql`excluded.submitted_at`,
                  sourceType: sql`excluded.source_type`,
                  size: sql`excluded.size`,
                },
              });
            const newVersions = [
              ...new Set(record.versions.map((v) => v.version).filter((v) => !existing.has(v))),
            ].toSorted((a, b) => a - b);
            return { latestVersion, newVersions };
          }),
        );
      }),

      markTreeStatus: Effect.fn("Db.markTreeStatus")(function* (
        id: string,
        version: number,
        status: "building" | "ready" | "failed",
        info?: TreeInfo,
      ) {
        const now = yield* DateTime.nowAsDate;
        yield* run("markTreeStatus", (db) =>
          db
            .update(paperVersions)
            .set({
              treeStatus: status,
              ...(status === "ready" && { treeBuiltAt: now }),
              ...(info?.builder !== undefined && { treeBuilder: info.builder }),
              ...(info?.source !== undefined && { treeSource: info.source }),
              ...(info?.quality !== undefined && { quality: info.quality }),
            })
            .where(and(eq(paperVersions.id, id), eq(paperVersions.version, version))),
        );
      }),

      markInferredStatus: Effect.fn("Db.markInferredStatus")(function* (
        id: string,
        version: number,
        status: "pending" | "ready" | "failed",
        info?: InferredInfo,
      ) {
        const now = yield* DateTime.nowAsDate;
        yield* run("markInferredStatus", (db) =>
          db
            .update(paperVersions)
            .set({
              inferredStatus: status,
              ...(status === "ready" && { inferredAt: now }),
              ...(info?.model !== undefined && { inferredModel: info.model }),
              ...(info?.prompt !== undefined && { inferredPrompt: info.prompt }),
            })
            .where(and(eq(paperVersions.id, id), eq(paperVersions.version, version))),
        );
      }),

      recordHarvestRun: Effect.fn("Db.recordHarvestRun")(function* (start: HarvestRunStart) {
        const now = yield* DateTime.nowAsDate;
        const rows = yield* run("recordHarvestRun", (db) =>
          db
            .insert(harvestRuns)
            .values({ ...start, status: "running", startedAt: now })
            .returning(),
        );
        const row = rows[0];
        if (row === undefined) {
          return yield* new DbError({
            operation: "recordHarvestRun",
            cause: new Error("insert returned no row"),
          });
        }
        return row;
      }),

      finishHarvestRun: Effect.fn("Db.finishHarvestRun")(function* (
        id: number,
        result: HarvestRunFinish,
      ) {
        const now = yield* DateTime.nowAsDate;
        const rows = yield* run("finishHarvestRun", (db) =>
          db
            .update(harvestRuns)
            .set({
              records: result.records,
              status: result.status,
              error: result.error ?? null,
              finishedAt: now,
            })
            .where(eq(harvestRuns.id, id))
            .returning(),
        );
        return rows[0];
      }),
    });

  static readonly layerFromConnectionString = (connectionString: string) =>
    Layer.succeed(
      Db,
      Db.make((operation, f) =>
        Effect.acquireRelease(
          Effect.tryPromise({
            try: async () => {
              const client = new Client({ connectionString });
              try {
                await client.connect();
              } catch (error) {
                await client.end().catch(() => undefined);
                throw error;
              }
              return client;
            },
            catch: (cause) => new DbError({ operation, cause }),
          }),
          (client) => Effect.ignore(Effect.tryPromise(() => client.end())),
        ).pipe(
          Effect.flatMap((client) =>
            Effect.tryPromise({
              try: () => f(drizzle({ client })),
              catch: (cause) => new DbError({ operation, cause }),
            }),
          ),
          Effect.scoped,
        ),
      ),
    );

  static readonly layer = Layer.unwrap(
    Config.Redacted("DATABASE_URL").pipe(
      Config.map((url) => Db.layerFromConnectionString(Redacted.value(url))),
    ),
  );
}
