import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { alias, type PgDatabase, type PgQueryResultHKT, type PgTable } from "drizzle-orm/pg-core";
import { Array as Arr, Config, Context, DateTime, Effect, Layer, Redacted } from "effect";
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
export type UpsertManyResult = UpsertResult & { readonly id: string };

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

export type PaperListQuery = {
  /** Inclusive lower bound on the v1 submission time. */
  readonly from: Date;
  /** Exclusive upper bound on the v1 submission time. */
  readonly until: Date;
  readonly category?: string | undefined;
  readonly limit: number;
  /** Keyset cursor: rows strictly after this one in `(submittedAt desc, id desc)` order. */
  readonly after?: { readonly submittedAt: Date; readonly id: string } | undefined;
};

export type PaperListRow = Pick<
  PaperRow,
  | "id"
  | "latestVersion"
  | "title"
  | "authors"
  | "abstract"
  | "categories"
  | "primaryCategory"
  | "license"
  | "doi"
  | "journalRef"
  | "comments"
> & {
  /** v1 submission time. */
  readonly submittedAt: Date;
  readonly latest: Pick<PaperVersionRow, "submittedAt" | "sourceType" | "size">;
};

/** Records per bulk statement, well under Postgres's 65,535 bind parameters. */
const UPSERT_CHUNK = 500;

const isUpsertable = (record: OaiRecord) =>
  record.versions.length > 0 && record.categories[0] !== undefined;

/** `ON CONFLICT DO UPDATE` assignments that take each listed column from the proposed row. */
const excluded = <T extends PgTable>(
  table: T,
  keys: ReadonlyArray<keyof T["_"]["columns"] & string>,
) => {
  const wanted = new Set<string>(keys);
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => wanted.has(key))
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
};

export class Db extends Context.Service<
  Db,
  {
    getPaper(id: string): Effect.Effect<PaperRow | undefined, DbError>;
    getLatestVersion(id: string): Effect.Effect<number | undefined, DbError>;
    listPapers(query: PaperListQuery): Effect.Effect<PaperListRow[], DbError>;
    listVersions(id: string): Effect.Effect<PaperVersionRow[], DbError>;
    upsertFromOai(record: OaiRecord): Effect.Effect<UpsertResult, DbError>;
    /** Skips records without versions or categories; results follow input order, deduplicated. */
    upsertManyFromOai(
      records: ReadonlyArray<OaiRecord>,
    ): Effect.Effect<ReadonlyArray<UpsertManyResult>, DbError>;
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
    /** Days on or after `from` with a successful one-day run that started after the day ended. */
    completedHarvestDays(from: string): Effect.Effect<string[], DbError>;
    finishHarvestRun(
      id: number,
      result: HarvestRunFinish,
    ): Effect.Effect<HarvestRunRow | undefined, DbError>;
  }
>()("@arxivv/db/Db") {
  static readonly make = (run: Run): Db["Service"] => {
    /** A few bulk statements in one transaction per chunk; results follow input order. */
    const upsertMany = Effect.fnUntraced(function* (
      operation: string,
      records: ReadonlyArray<OaiRecord>,
    ) {
      if (records.length === 0) return [];
      const now = yield* DateTime.nowAsDate;
      const unique = [...new Map(records.map((record) => [record.id, record])).values()];
      const chunks = yield* Effect.forEach(Arr.chunksOf(unique, UPSERT_CHUNK), (chunk) =>
        run(operation, (db) =>
          db.transaction(async (tx): Promise<ReadonlyArray<UpsertManyResult>> => {
            const existing = new Map<string, Set<number>>();
            const known = await tx
              .select({ id: paperVersions.id, version: paperVersions.version })
              .from(paperVersions)
              .where(
                inArray(
                  paperVersions.id,
                  chunk.map((record) => record.id),
                ),
              );
            for (const { id, version } of known) {
              existing.set(id, (existing.get(id) ?? new Set()).add(version));
            }
            const rows = chunk.map((record) => {
              const versions = existing.get(record.id) ?? new Set<number>();
              const latestVersion = Math.max(...versions, ...record.versions.map((v) => v.version));
              const newVersions = [
                ...new Set(record.versions.map((v) => v.version).filter((v) => !versions.has(v))),
              ].toSorted((a, b) => a - b);
              return { record, result: { id: record.id, latestVersion, newVersions } };
            });
            await tx
              .insert(papers)
              .values(
                rows.map(({ record, result }) => ({
                  id: record.id,
                  latestVersion: result.latestVersion,
                  title: record.title,
                  authors: record.authors,
                  abstract: record.abstract,
                  categories: [...record.categories],
                  primaryCategory: record.categories[0] ?? "",
                  license: record.license ?? null,
                  doi: record.doi ?? null,
                  journalRef: record.journalRef ?? null,
                  comments: record.comments ?? null,
                  reportNo: record.reportNo ?? null,
                  submitter: record.submitter ?? null,
                  harvestedAt: now,
                  updatedAt: now,
                })),
              )
              .onConflictDoUpdate({
                target: papers.id,
                set: excluded(papers, [
                  "latestVersion",
                  "title",
                  "authors",
                  "abstract",
                  "categories",
                  "primaryCategory",
                  "license",
                  "doi",
                  "journalRef",
                  "comments",
                  "reportNo",
                  "submitter",
                  "updatedAt",
                ]),
              });
            const versions = new Map(
              chunk.flatMap((record) =>
                record.versions.map((v) => [
                  `${record.id}v${v.version}`,
                  {
                    id: record.id,
                    version: v.version,
                    submittedAt: v.submittedAt,
                    sourceType: v.sourceType ?? null,
                    size: v.size ?? null,
                  },
                ]),
              ),
            );
            await tx
              .insert(paperVersions)
              .values([...versions.values()])
              .onConflictDoUpdate({
                target: [paperVersions.id, paperVersions.version],
                set: excluded(paperVersions, ["submittedAt", "sourceType", "size"]),
              });
            return rows.map(({ result }) => result);
          }),
        ),
      );
      return chunks.flat();
    });

    return Db.of({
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

      listPapers: Effect.fn("Db.listPapers")((query: PaperListQuery) => {
        const first = alias(paperVersions, "first");
        const latest = alias(paperVersions, "latest");
        return run("listPapers", (db) =>
          db
            .select({
              id: papers.id,
              latestVersion: papers.latestVersion,
              title: papers.title,
              authors: papers.authors,
              abstract: papers.abstract,
              categories: papers.categories,
              primaryCategory: papers.primaryCategory,
              license: papers.license,
              doi: papers.doi,
              journalRef: papers.journalRef,
              comments: papers.comments,
              submittedAt: first.submittedAt,
              latest: {
                submittedAt: latest.submittedAt,
                sourceType: latest.sourceType,
                size: latest.size,
              },
            })
            .from(first)
            .innerJoin(papers, eq(papers.id, first.id))
            .innerJoin(
              latest,
              and(eq(latest.id, papers.id), eq(latest.version, papers.latestVersion)),
            )
            .where(
              and(
                eq(first.version, 1),
                gte(first.submittedAt, query.from),
                lt(first.submittedAt, query.until),
                query.category === undefined
                  ? undefined
                  : arrayContains(papers.categories, [query.category]),
                query.after === undefined
                  ? undefined
                  : or(
                      lt(first.submittedAt, query.after.submittedAt),
                      and(
                        eq(first.submittedAt, query.after.submittedAt),
                        lt(papers.id, query.after.id),
                      ),
                    ),
              ),
            )
            .orderBy(desc(first.submittedAt), desc(papers.id))
            .limit(query.limit),
        );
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
        if (!isUpsertable(record)) {
          return yield* new DbError({
            operation: "upsertFromOai",
            cause: new Error(`OAI record ${record.id} has no versions or no categories`),
          });
        }
        const [result] = yield* upsertMany("upsertFromOai", [record]);
        if (result === undefined) {
          return yield* new DbError({
            operation: "upsertFromOai",
            cause: new Error("upsert returned no result"),
          });
        }
        return { latestVersion: result.latestVersion, newVersions: result.newVersions };
      }),

      upsertManyFromOai: Effect.fn("Db.upsertManyFromOai")((records: ReadonlyArray<OaiRecord>) =>
        upsertMany("upsertManyFromOai", records.filter(isUpsertable)),
      ),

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

      completedHarvestDays: Effect.fn("Db.completedHarvestDays")(function* (from: string) {
        const rows = yield* run("completedHarvestDays", (db) =>
          db
            .selectDistinct({ day: harvestRuns.fromDate })
            .from(harvestRuns)
            .where(
              and(
                eq(harvestRuns.status, "ok"),
                eq(harvestRuns.fromDate, harvestRuns.untilDate),
                gte(harvestRuns.fromDate, from),
                sql`${harvestRuns.startedAt} >= (${harvestRuns.fromDate} + 1)::timestamp at time zone 'UTC'`,
              ),
            ),
        );
        return rows.map((row) => row.day);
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
  };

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
