import { assert, describe, layer } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Db, type OaiRecord } from "../src/index.ts";
import { layerTest } from "../src/testing.ts";

const record = (id: string, versions: number[]): OaiRecord => ({
  id,
  title: "Attention Is All You Need",
  authors: "Ashish Vaswani, Noam Shazeer",
  abstract: "The dominant sequence transduction models...",
  categories: ["cs.CL", "cs.LG"],
  license: "http://arxiv.org/licenses/nonexclusive-distrib/1.0/",
  versions: versions.map((version) => ({
    version,
    submittedAt: new Date(Date.UTC(2017, 5, 11 + version)),
    sourceType: "D",
    size: `${version * 100}kb`,
  })),
});

describe("Db", () => {
  layer(layerTest)((it) => {
    it.effect("upserts a new paper and reports new versions", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        assert.isUndefined(yield* db.getPaper("1706.03762"));

        const first = yield* db.upsertFromOai(record("1706.03762", [1, 2]));
        assert.deepStrictEqual(first, { latestVersion: 2, newVersions: [1, 2] });

        const paper = yield* db.getPaper("1706.03762");
        assert.strictEqual(paper?.primaryCategory, "cs.CL");
        assert.deepStrictEqual(paper?.categories, ["cs.CL", "cs.LG"]);
        assert.isNull(paper?.doi);
        assert.strictEqual(yield* db.getLatestVersion("1706.03762"), 2);

        const second = yield* db.upsertFromOai({
          ...record("1706.03762", [1, 2, 3]),
          doi: "10.48550/arXiv.1706.03762",
        });
        assert.deepStrictEqual(second, { latestVersion: 3, newVersions: [3] });
        assert.strictEqual(yield* db.getLatestVersion("1706.03762"), 3);
        assert.strictEqual((yield* db.getPaper("1706.03762"))?.doi, "10.48550/arXiv.1706.03762");

        const versions = yield* db.listVersions("1706.03762");
        assert.deepStrictEqual(
          versions.map((v) => [v.version, v.treeStatus, v.inferredStatus]),
          [
            [1, "none", "none"],
            [2, "none", "none"],
            [3, "none", "none"],
          ],
        );

        const again = yield* db.upsertFromOai(record("1706.03762", [1, 2, 3]));
        assert.deepStrictEqual(again, { latestVersion: 3, newVersions: [] });
      }),
    );

    it.effect("bulk upserts in chunks, skipping invalid records and keeping build status", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        yield* db.upsertFromOai(record("2501.00001", [1]));
        yield* db.markTreeStatus("2501.00001", 1, "ready");

        const many = Array.from({ length: 1201 }, (_, i) =>
          record(`2502.${String(i).padStart(5, "0")}`, [1]),
        );
        const results = yield* db.upsertManyFromOai([
          record("2501.00001", [1, 2]),
          record("2501.00002", []),
          ...many,
          { ...record("2501.00001", [1, 2]), title: "Retitled" },
        ]);
        assert.strictEqual(results.length, 1202);
        assert.deepStrictEqual(results[0], {
          id: "2501.00001",
          latestVersion: 2,
          newVersions: [2],
        });
        assert.deepStrictEqual(results.at(-1), {
          id: "2502.01200",
          latestVersion: 1,
          newVersions: [1],
        });
        assert.isUndefined(yield* db.getPaper("2501.00002"));
        assert.strictEqual((yield* db.getPaper("2501.00001"))?.title, "Retitled");
        assert.strictEqual(yield* db.getLatestVersion("2502.01200"), 1);
        const versions = yield* db.listVersions("2501.00001");
        assert.deepStrictEqual(
          versions.map((v) => [v.version, v.treeStatus, v.size]),
          [
            [1, "ready", "100kb"],
            [2, "none", "200kb"],
          ],
        );
      }),
    );

    it.effect("rejects a record without versions", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        const error = yield* Effect.flip(db.upsertFromOai(record("hep-th/9901001", [])));
        assert.strictEqual(error._tag, "DbError");
        assert.strictEqual(error.operation, "upsertFromOai");
      }),
    );

    it.effect("marks tree and inferred status", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        yield* db.upsertFromOai(record("hep-th/9901001", [1]));

        yield* db.markTreeStatus("hep-th/9901001", 1, "building");
        let [v] = yield* db.listVersions("hep-th/9901001");
        assert.strictEqual(v?.treeStatus, "building");
        assert.isNull(v?.treeBuiltAt);

        yield* db.markTreeStatus("hep-th/9901001", 1, "ready", {
          builder: "tree@1.0.0",
          source: "arxiv-html",
          quality: 0.5,
        });
        yield* db.markInferredStatus("hep-th/9901001", 1, "pending");
        [v] = yield* db.listVersions("hep-th/9901001");
        assert.strictEqual(v?.treeStatus, "ready");
        assert.instanceOf(v?.treeBuiltAt, Date);
        assert.strictEqual(v?.treeBuilder, "tree@1.0.0");
        assert.strictEqual(v?.treeSource, "arxiv-html");
        assert.strictEqual(v?.quality, 0.5);
        assert.strictEqual(v?.inferredStatus, "pending");
        assert.isNull(v?.inferredAt);

        yield* db.markInferredStatus("hep-th/9901001", 1, "ready", {
          model: "claude-haiku-4-5",
          prompt: "2026-10-14.1",
        });
        [v] = yield* db.listVersions("hep-th/9901001");
        assert.strictEqual(v?.inferredStatus, "ready");
        assert.instanceOf(v?.inferredAt, Date);
        assert.strictEqual(v?.inferredModel, "claude-haiku-4-5");
        assert.strictEqual(v?.inferredPrompt, "2026-10-14.1");
      }),
    );

    it.effect("records a harvest run lifecycle", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        const run = yield* db.recordHarvestRun({ fromDate: "2026-10-13", untilDate: "2026-10-14" });
        assert.strictEqual(run.status, "running");
        assert.strictEqual(run.records, 0);
        assert.strictEqual(run.fromDate, "2026-10-13");
        assert.isNull(run.finishedAt);

        const done = yield* db.finishHarvestRun(run.id, { records: 42, status: "ok" });
        assert.strictEqual(done?.status, "ok");
        assert.strictEqual(done?.records, 42);
        assert.isNull(done?.error);
        assert.instanceOf(done?.finishedAt, Date);

        const started = yield* db.recordHarvestRun({
          fromDate: "2026-10-14",
          untilDate: "2026-10-14",
        });
        assert.notStrictEqual(started.id, run.id);
        const failed = yield* db.finishHarvestRun(started.id, {
          records: 0,
          status: "failed",
          error: "timeout",
        });
        assert.strictEqual(failed?.status, "failed");
        assert.strictEqual(failed?.error, "timeout");
        assert.isUndefined(yield* db.finishHarvestRun(9999, { records: 0, status: "ok" }));
      }),
    );

    it.effect("lists papers by v1 submission time, newest first, with a keyset cursor", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        const submitted = (id: string, day: number, categories: string[]) =>
          db.upsertFromOai({
            ...record(id, []),
            categories,
            versions: [{ version: 1, submittedAt: new Date(Date.UTC(2026, 8, day, 12)) }],
          });
        yield* submitted("2609.00001", 1, ["cs.CL"]);
        yield* submitted("2609.00002", 2, ["cs.LG", "cs.CL"]);
        yield* submitted("2609.00003", 2, ["math.AG"]);
        yield* db.upsertFromOai({
          ...record("2609.00003", []),
          categories: ["math.AG"],
          versions: [
            { version: 1, submittedAt: new Date(Date.UTC(2026, 8, 2, 12)) },
            {
              version: 2,
              submittedAt: new Date(Date.UTC(2026, 8, 12, 12)),
              sourceType: "I",
              size: "0kb",
            },
          ],
        });
        yield* submitted("2609.00004", 5, ["cs.CL"]);

        const query = {
          from: new Date(Date.UTC(2026, 8, 1)),
          until: new Date(Date.UTC(2026, 8, 5)),
          limit: 10,
        };
        const all = yield* db.listPapers(query);
        assert.deepStrictEqual(
          all.map((row) => row.id),
          ["2609.00003", "2609.00002", "2609.00001"],
        );
        const revised = all[0];
        assert.strictEqual(revised?.latestVersion, 2);
        assert.deepStrictEqual(revised?.submittedAt, new Date(Date.UTC(2026, 8, 2, 12)));
        assert.deepStrictEqual(revised?.latest, {
          submittedAt: new Date(Date.UTC(2026, 8, 12, 12)),
          sourceType: "I",
          size: "0kb",
        });

        const cl = yield* db.listPapers({ ...query, category: "cs.CL" });
        assert.deepStrictEqual(
          cl.map((row) => row.id),
          ["2609.00002", "2609.00001"],
        );

        const [page] = yield* db.listPapers({ ...query, limit: 1 });
        assert.strictEqual(page?.id, "2609.00003");
        const rest = yield* db.listPapers({
          ...query,
          after: { submittedAt: page?.submittedAt ?? new Date(0), id: page?.id ?? "" },
        });
        assert.deepStrictEqual(
          rest.map((row) => row.id),
          ["2609.00002", "2609.00001"],
        );
      }),
    );

    it.effect("counts a day as harvested only after a successful run started once it ended", () =>
      Effect.gen(function* () {
        const db = yield* Db;
        const harvestAt = (day: string, at: number, status: "ok" | "failed" = "ok") =>
          Effect.gen(function* () {
            yield* TestClock.setTime(at);
            const run = yield* db.recordHarvestRun({ fromDate: day, untilDate: day });
            yield* db.finishHarvestRun(run.id, { records: 1, status });
          });
        yield* harvestAt("2026-08-01", Date.UTC(2026, 7, 2, 4));
        yield* harvestAt("2026-08-02", Date.UTC(2026, 7, 2, 4));
        yield* harvestAt("2026-08-03", Date.UTC(2026, 7, 4, 4), "failed");
        yield* harvestAt("2026-08-04", Date.UTC(2026, 7, 5, 0));
        yield* harvestAt("2026-07-31", Date.UTC(2026, 7, 1, 4));

        const days = yield* db.completedHarvestDays("2026-08-01");
        assert.deepStrictEqual(days.toSorted(), ["2026-08-01", "2026-08-04"]);
      }),
    );
  });
});
