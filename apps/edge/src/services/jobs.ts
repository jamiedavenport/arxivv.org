import type { Job } from "@arxivv/schema";
import { Context, Effect, Layer, Schema } from "effect";

export class JobsError extends Schema.TaggedError<JobsError>()("JobsError", {
  cause: Schema.Defect(),
}) {}

export class Jobs extends Context.Service<
  Jobs,
  { send(jobs: ReadonlyArray<Job>): Effect.Effect<void, JobsError> }
>()("arxivv-edge/Jobs") {
  static readonly layer = (queue: Queue) =>
    Layer.succeed(
      Jobs,
      Jobs.of({
        send: Effect.fn("Jobs.send")((jobs: ReadonlyArray<Job>) =>
          Effect.tryPromise({
            try: () => queue.sendBatch(jobs.map((body) => ({ body }))),
            catch: (cause) => new JobsError({ cause }),
          }),
        ),
      }),
    );
}
