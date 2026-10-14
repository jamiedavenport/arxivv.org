import { Db } from "@arxivv/db";
import { SCHEMA_VERSION, type Idv, type StoredTree, splitIdv } from "@arxivv/schema";
import { BUILDER_VERSION, buildTree, scoreQuality } from "@arxivv/tree";
import { DateTime, Effect, Schema } from "effect";
import { MissingObject } from "../errors.ts";
import { Papers, paperKeys } from "../storage.ts";
import { type JobContext, readJson } from "./context.ts";

const StoredBuilder = Schema.Struct({ builder: Schema.String });

const build = Effect.fnUntraced(function* (idv: Idv, previous: string | undefined) {
  const keys = paperKeys(idv);
  const papers = yield* Papers;
  const html = yield* papers.getText(keys.html);
  if (html === undefined) return yield* new MissingObject({ key: keys.html });

  const { document, stats } = buildTree(html, { idv });
  const quality = scoreQuality(stats);
  const tree: StoredTree = {
    schema: SCHEMA_VERSION,
    idv,
    builder: BUILDER_VERSION,
    source: "arxiv-html",
    builtAt: DateTime.formatIso(yield* DateTime.now),
    quality,
    document,
  };
  yield* papers.putJson(keys.tree, tree);
  yield* Effect.annotateCurrentSpan({
    "arxivv.quality": quality.score,
    "arxivv.builder": BUILDER_VERSION,
    "arxivv.previous_builder": previous ?? "",
  });

  const { id, version } = splitIdv(idv);
  return yield* (yield* Db).markTreeStatus(id, version, "ready", {
    builder: BUILDER_VERSION,
    source: tree.source,
    quality: quality.score,
  });
});

export const rebuild = Effect.fn("job.rebuild.run")(function* ({ idv }: JobContext) {
  const current = yield* readJson(paperKeys(idv).tree, StoredBuilder);
  return yield* current?.builder === BUILDER_VERSION
    ? Effect.logInfo("tree already current").pipe(Effect.annotateLogs({ builder: BUILDER_VERSION }))
    : build(idv, current?.builder);
});
