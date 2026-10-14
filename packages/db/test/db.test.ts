import { assert, describe, layer } from "@effect/vitest";
import { Effect } from "effect";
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
  });
});
