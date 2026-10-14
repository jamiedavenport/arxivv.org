import { Arxiv, type ArxivRequestError } from "@arxivv/arxiv";
import { type Block, type Document, StoredTree } from "@arxivv/schema";
import { Effect } from "effect";
import { absurd, InvalidObject } from "../errors.ts";
import type { StorageError } from "../storage.ts";
import { Papers, paperKeys } from "../storage.ts";
import { type JobContext, requireJson } from "./context.ts";

const childBlocks = (block: Block): ReadonlyArray<Block> => {
  switch (block.type) {
    case "section":
    case "theorem":
    case "quote":
      return block.children;
    case "figure":
      return block.children ?? [];
    case "list":
      return block.items.flat();
    case "paragraph":
    case "equation":
    case "table":
    case "code":
    case "raw":
      return [];
    default:
      return absurd(block);
  }
};

/** Every distinct `Image.src` in the document, in reading order. */
export const imageSources = (document: Document): ReadonlyArray<string> => {
  const sources = new Set<string>();
  const visit = (blocks: ReadonlyArray<Block>): void => {
    for (const block of blocks) {
      if (block.type === "figure") for (const image of block.images) sources.add(image.src);
      visit(childBlocks(block));
    }
  };
  visit(document.abstract);
  visit(document.body);
  visit(document.appendices);
  for (const note of document.footnotes) visit(note.content);
  return [...sources];
};

const isSafePath = (path: string) =>
  path.length > 0 && !/^[a-z]+:/iu.test(path) && !path.split("/").includes("..");

export const mirrorAssets = Effect.fn("job.mirror-assets.run")(function* ({ idv }: JobContext) {
  const keys = paperKeys(idv);
  const tree = yield* requireJson(keys.tree, StoredTree);
  const papers = yield* Papers;
  const arxiv = yield* Arxiv;
  const sources = imageSources(tree.document);
  const counts = { stored: 0, skipped: 0, failed: 0 };

  const mirror = (
    src: string,
  ): Effect.Effect<void, ArxivRequestError | InvalidObject | StorageError> =>
    isSafePath(src)
      ? Effect.gen(function* () {
          const key = keys.asset(src);
          if (yield* papers.exists(key)) {
            counts.skipped++;
          } else {
            const asset = yield* arxiv.fetchAsset(idv, src);
            yield* papers.put(key, asset.body, asset.contentType);
            counts.stored++;
          }
        })
      : Effect.fail(new InvalidObject({ key: src, detail: "unsafe asset path" }));

  yield* Effect.forEach(
    sources,
    (src) =>
      mirror(src).pipe(
        Effect.catch((error) => {
          counts.failed++;
          return Effect.logWarning("asset mirror failed").pipe(
            Effect.annotateLogs({ src, error: `${error._tag}: ${error.message}` }),
          );
        }),
      ),
    { concurrency: 2, discard: true },
  );

  yield* Effect.annotateCurrentSpan({
    "assets.total": sources.length,
    "assets.stored": counts.stored,
    "assets.skipped": counts.skipped,
    "assets.failed": counts.failed,
  });
  yield* Effect.logInfo("assets mirrored").pipe(
    Effect.annotateLogs({ total: sources.length, ...counts }),
  );
});
