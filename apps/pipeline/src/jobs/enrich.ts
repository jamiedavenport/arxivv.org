import { Db } from "@arxivv/db";
import { Inferred, StoredTree, splitIdv } from "@arxivv/schema";
import { type MarkdownMetadata, renderMarkdown } from "@arxivv/tree";
import { Config, DateTime, Effect } from "effect";
import { Claude, HAIKU, SONNET } from "../claude/client.ts";
import {
  HAIKU_INSTRUCTION,
  HAIKU_SYSTEM,
  PROMPT_VERSION,
  SONNET_INSTRUCTION,
  SONNET_SYSTEM,
  paperBlock,
  truncateMarkdown,
} from "../claude/prompts.ts";
import { HaikuFields, SonnetFields } from "../claude/schemas.ts";
import { describe, isRetryable, type JobError } from "../errors.ts";
import { Papers, paperKeys } from "../storage.ts";
import { type JobContext, readJson } from "./context.ts";

/** Deliveries after which a retryable failure is recorded as `failed` instead of retried. */
export const MAX_ENRICH_ATTEMPTS = 3;

export const ENRICH_MAX_CHARS = Config.Int("ENRICH_MAX_CHARS").pipe(Config.withDefault(400_000));

export const INFERRED_MODEL = `${HAIKU}+${SONNET}`;

const HAIKU_KEYS = Object.keys(HaikuFields.fields);
const SONNET_KEYS = Object.keys(SonnetFields.fields);

export const enrichWillRetry = (error: JobError, attempts: number) =>
  isRetryable(error) && attempts < MAX_ENRICH_ATTEMPTS;

const loadMetadata = Effect.fnUntraced(function* (id: string, version: number) {
  const db = yield* Db;
  const paper = yield* db.getPaper(id);
  if (paper === undefined) return undefined;
  const submitted = (yield* db.listVersions(id)).find((v) => v.version === version)?.submittedAt;
  const metadata: MarkdownMetadata = {
    title: paper.title,
    authors: paper.authors,
    categories: paper.categories,
    ...(submitted === undefined ? {} : { date: submitted.toISOString().slice(0, 10) }),
    ...(paper.license === null ? {} : { license: paper.license }),
  };
  return metadata;
});

const run = Effect.fnUntraced(function* ({ idv }: JobContext) {
  const keys = paperKeys(idv);
  const { id, version } = splitIdv(idv);

  const existing = yield* readJson(keys.inferred, Inferred).pipe(
    Effect.catchTag("InvalidObject", () => Effect.succeed(undefined)),
  );
  if (existing?.status === "ready" && existing.promptVersion === PROMPT_VERSION) {
    yield* Effect.annotateCurrentSpan("enrich.skipped", true);
    return yield* Effect.logInfo("inferred already ready").pipe(
      Effect.annotateLogs({ promptVersion: PROMPT_VERSION }),
    );
  }

  const tree = yield* readJson(keys.tree, StoredTree);
  if (tree === undefined) {
    return yield* Effect.logWarning("tree.json missing; skipping enrichment").pipe(
      Effect.annotateLogs({ key: keys.tree }),
    );
  }

  const metadata = yield* loadMetadata(id, version);
  const markdown = renderMarkdown({
    document: tree.document,
    idv,
    assetBaseUrl: "assets",
    ...(metadata === undefined ? {} : { metadata }),
  });
  const truncated = truncateMarkdown(markdown, yield* Effect.orDie(ENRICH_MAX_CHARS));
  yield* Effect.annotateCurrentSpan({
    "enrich.chars": markdown.length,
    "enrich.truncated": truncated.length < markdown.length,
  });
  const paper = paperBlock(truncated);

  const claude = yield* Claude;
  const [haiku, sonnet] = yield* Effect.all(
    [
      claude.extract({
        model: HAIKU,
        system: HAIKU_SYSTEM,
        paper,
        instruction: HAIKU_INSTRUCTION,
        schema: HaikuFields,
      }),
      claude.extract({
        model: SONNET,
        system: SONNET_SYSTEM,
        paper,
        instruction: SONNET_INSTRUCTION,
        schema: SonnetFields,
      }),
    ],
    { concurrency: 2 },
  );

  const inferred: Inferred = {
    status: "ready",
    models: [
      { model: HAIKU, fields: HAIKU_KEYS },
      { model: SONNET, fields: SONNET_KEYS },
    ],
    promptVersion: PROMPT_VERSION,
    generatedAt: DateTime.formatIso(yield* DateTime.now),
    fields: { ...haiku, ...sonnet },
  };
  yield* (yield* Papers).putJson(keys.inferred, inferred);
  return yield* (yield* Db).markInferredStatus(id, version, "ready", {
    model: INFERRED_MODEL,
    prompt: PROMPT_VERSION,
  });
});

const recordFailure = Effect.fnUntraced(function* ({ idv }: JobContext, error: JobError) {
  const { id, version } = splitIdv(idv);
  const inferred: Inferred = {
    status: "failed",
    error: describe(error),
    failedAt: DateTime.formatIso(yield* DateTime.now),
  };
  yield* (yield* Papers).putJson(paperKeys(idv).inferred, inferred);
  yield* (yield* Db).markInferredStatus(id, version, "failed", { prompt: PROMPT_VERSION });
});

export const enrich = Effect.fn("job.enrich.run")(function* (context: JobContext) {
  yield* run(context).pipe(
    Effect.tapError((error) =>
      enrichWillRetry(error, context.attempts)
        ? Effect.void
        : recordFailure(context, error).pipe(
            Effect.matchEffect({
              onFailure: (cause) =>
                Effect.logError("could not record enrichment failure").pipe(
                  Effect.annotateLogs({ error: describe(cause) }),
                ),
              onSuccess: () => Effect.void,
            }),
          ),
    ),
  );
});
