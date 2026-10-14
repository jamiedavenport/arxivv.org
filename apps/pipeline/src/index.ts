import type { Arxiv } from "@arxivv/arxiv";
import type { Db } from "@arxivv/db";
import type { PipelineEnv } from "@arxivv/infra/env";
import { Job, splitIdv } from "@arxivv/schema";
import { Cause, Effect, Schema } from "effect";
import { OtlpExporter } from "effect/observability";
import type { Claude } from "./claude/client.ts";
import { absurd, describe, isRetryable, type JobError, retryDelaySeconds } from "./errors.ts";
import type { JobContext } from "./jobs/context.ts";
import { enrich, enrichWillRetry } from "./jobs/enrich.ts";
import { mirrorAssets } from "./jobs/mirror-assets.ts";
import { rebuild } from "./jobs/rebuild.ts";
import type { Papers } from "./storage.ts";
import { makeRuntime, type PipelineRuntime, type RuntimeOverrides } from "./runtime.ts";

const dispatch = (
  job: Job,
  context: JobContext,
): Effect.Effect<void, JobError, Arxiv | Claude | Db | Papers> => {
  switch (job.type) {
    case "mirror-assets":
      return mirrorAssets(context);
    case "enrich":
      return enrich(context);
    case "rebuild":
      return rebuild(context);
    default:
      return absurd(job);
  }
};

const shouldRetry = (job: Job, error: JobError, attempts: number) =>
  job.type === "enrich" ? enrichWillRetry(error, attempts) : isRetryable(error);

const retry = (message: Message) =>
  Effect.sync(() => message.retry({ delaySeconds: retryDelaySeconds(message.attempts) }));

const runJob = (job: Job, message: Message) => {
  const { id, version } = splitIdv(job.idv);
  return dispatch(job, { idv: job.idv, attempts: message.attempts }).pipe(
    Effect.andThen(Effect.sync(() => message.ack())),
    Effect.catch((error: JobError) => {
      const retrying = shouldRetry(job, error, message.attempts);
      return Effect.gen(function* () {
        yield* Effect.annotateCurrentSpan({
          "job.outcome": retrying ? "retry" : "failed",
          "job.error": describe(error),
        });
        if (retrying) {
          yield* Effect.logWarning("job failed; retrying").pipe(
            Effect.annotateLogs({ error: describe(error) }),
          );
          return yield* retry(message);
        }
        yield* Effect.logError("job failed permanently").pipe(
          Effect.annotateLogs({ error: describe(error) }),
        );
        return yield* Effect.sync(() => message.ack());
      });
    }),
    Effect.catchCause((cause) =>
      Effect.logError("job defect; retrying").pipe(
        Effect.annotateLogs({ cause: Cause.pretty(cause) }),
        Effect.andThen(retry(message)),
      ),
    ),
    Effect.annotateLogs({ job: job.type, idv: job.idv, messageId: message.id }),
    Effect.withSpan(`job.${job.type}`, {
      attributes: {
        "job.type": job.type,
        "arxiv.id": id,
        "arxiv.version": version,
        "message.attempts": message.attempts,
      },
    }),
  );
};

const handleMessage = (message: Message) =>
  Schema.decodeUnknownEffect(Job)(message.body).pipe(
    Effect.matchEffect({
      onFailure: (error) =>
        Effect.logError("undecodable job; dropping").pipe(
          Effect.annotateLogs({ messageId: message.id, error: error.message }),
          Effect.andThen(Effect.sync(() => message.ack())),
        ),
      onSuccess: (job) => runJob(job, message),
    }),
  );

export const consume = (batch: MessageBatch) =>
  Effect.forEach(batch.messages, handleMessage, { concurrency: 4, discard: true });

export const makeHandler = (overrides?: RuntimeOverrides) => {
  let runtime: PipelineRuntime | undefined;
  return {
    fetch: (request) =>
      new URL(request.url).pathname === "/health"
        ? Response.json({ ok: true })
        : new Response("Not Found", { status: 404 }),
    async queue(batch, env, ctx) {
      runtime ??= makeRuntime(env, overrides);
      const rt = runtime;
      try {
        await rt.runPromise(consume(batch));
      } finally {
        ctx.waitUntil(rt.runPromise(OtlpExporter.Flusher.use((flusher) => flusher.flush)));
      }
    },
  } satisfies ExportedHandler<PipelineEnv>;
};

export default makeHandler();
