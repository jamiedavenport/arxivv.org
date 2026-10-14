import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { Config, Context, Effect, Layer, Redacted, Schema } from "effect";
import { outputSchema } from "./schemas.ts";

export const HAIKU = "claude-haiku-4-5";
export const SONNET = "claude-sonnet-5-5";
export type ClaudeModel = typeof HAIKU | typeof SONNET;

/** Server-side refusal fallback, `"default"` routing (Claude API only). */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export class ClaudeError extends Schema.TaggedError<ClaudeError>()("ClaudeError", {
  model: Schema.String,
  reason: Schema.Literals(["api", "connection", "refusal", "max_tokens", "invalid_output"]),
  status: Schema.optional(Schema.Number),
  detail: Schema.String,
  retryable: Schema.Boolean,
}) {}

export interface ExtractRequest<A> {
  readonly model: ClaudeModel;
  readonly system: string;
  /** Large, stable block; marked with `cache_control`. */
  readonly paper: string;
  readonly instruction: string;
  readonly schema: Schema.Decoder<A>;
}

export interface ClaudeOptions {
  readonly fetch?: typeof fetch;
  readonly maxRetries?: number;
}

type Usage = Pick<
  Anthropic.Usage,
  "input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens"
>;
type Block = { readonly type: string; readonly text?: string };
interface Reply {
  readonly model: string;
  readonly stop_reason: string | null;
  readonly content: ReadonlyArray<Block>;
  readonly usage: Usage;
}

const RETRYABLE_STATUS = (status: number) =>
  status === 408 || status === 409 || status === 429 || status >= 500;

const toClaudeError = (model: string) => (cause: unknown) => {
  if (cause instanceof APIConnectionError) {
    return new ClaudeError({ model, reason: "connection", detail: cause.message, retryable: true });
  }
  if (cause instanceof APIError && cause.status !== undefined) {
    return new ClaudeError({
      model,
      reason: "api",
      status: cause.status,
      detail: cause.message,
      retryable: RETRYABLE_STATUS(cause.status),
    });
  }
  return new ClaudeError({ model, reason: "api", detail: String(cause), retryable: false });
};

export class Claude extends Context.Service<
  Claude,
  { extract<A>(request: ExtractRequest<A>): Effect.Effect<A, ClaudeError> }
>()("arxivv-pipeline/Claude") {
  static readonly layer = (options: ClaudeOptions = {}) =>
    Layer.effect(
      Claude,
      Effect.gen(function* () {
        const apiKey = yield* Config.Redacted("ANTHROPIC_API_KEY");

        const send = (request: ExtractRequest<unknown>): Promise<Reply> => {
          const client = new Anthropic({
            apiKey: Redacted.value(apiKey),
            timeout: 180_000,
            maxRetries: options.maxRetries ?? 2,
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          });
          const system = request.system;
          const messages: Array<Anthropic.MessageParam> = [
            {
              role: "user",
              content: [
                { type: "text", text: request.paper, cache_control: { type: "ephemeral" } },
                { type: "text", text: request.instruction },
              ],
            },
          ];
          const format = { type: "json_schema" as const, schema: outputSchema(request.schema) };
          return request.model === HAIKU
            ? client.messages.create({
                model: HAIKU,
                max_tokens: 8192,
                system,
                messages,
                output_config: { format },
              })
            : client.beta.messages.create({
                model: SONNET,
                max_tokens: 16_000,
                betas: [FALLBACK_BETA],
                fallbacks: "default",
                system,
                messages,
                output_config: { effort: "low", format },
              });
        };

        const extract = Effect.fn("Claude.extract")(function* <A>(request: ExtractRequest<A>) {
          const { model } = request;
          const reply = yield* Effect.tryPromise({
            try: () => send(request),
            catch: toClaudeError(model),
          });
          const usage = {
            "claude.model": model,
            "claude.served_by": reply.model,
            "claude.stop_reason": reply.stop_reason ?? "",
            "claude.input_tokens": reply.usage.input_tokens,
            "claude.output_tokens": reply.usage.output_tokens,
            "claude.cache_read_tokens": reply.usage.cache_read_input_tokens ?? 0,
            "claude.cache_creation_tokens": reply.usage.cache_creation_input_tokens ?? 0,
          };
          yield* Effect.annotateCurrentSpan(usage);
          yield* Effect.logInfo("claude usage").pipe(Effect.annotateLogs(usage));

          if (reply.stop_reason === "refusal" || reply.stop_reason === "max_tokens") {
            return yield* new ClaudeError({
              model,
              reason: reply.stop_reason,
              detail: `stop_reason ${reply.stop_reason}`,
              retryable: false,
            });
          }
          const text = reply.content
            .filter((block) => block.type === "text")
            .map((block) => block.text ?? "")
            .join("");
          return yield* Effect.try({
            try: (): unknown => JSON.parse(text),
            catch: (cause) =>
              new ClaudeError({
                model,
                reason: "invalid_output",
                detail: String(cause),
                retryable: false,
              }),
          }).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(request.schema)),
            Effect.mapError((error) =>
              error instanceof ClaudeError
                ? error
                : new ClaudeError({
                    model,
                    reason: "invalid_output",
                    detail: error.message,
                    retryable: false,
                  }),
            ),
          );
        });

        return Claude.of({ extract });
      }),
    );
}
