import { Arxiv, ArxivGate } from "@arxivv/arxiv";
import { Db } from "@arxivv/db";
import type { PipelineEnv } from "@arxivv/infra/env";
import { Config, ConfigProvider, Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpExporter, OtlpSerialization, OtlpTracer } from "effect/observability";
import { Claude } from "./claude/client.ts";
import { Papers } from "./storage.ts";

/** Name of the global `ArxivGate` Durable Object instance shared with the edge. */
export const ARXIV_GATE_NAME = "global";

export interface RuntimeOverrides {
  readonly gate?: Layer.Layer<ArxivGate>;
  readonly db?: Layer.Layer<Db>;
  /** Outbound fetch for arXiv and the Anthropic API. */
  readonly fetch?: typeof fetch;
  readonly claudeMaxRetries?: number;
}

const Telemetry = Layer.unwrap(
  Effect.gen(function* () {
    const token = yield* Config.Redacted("AXIOM_TOKEN").pipe(Config.withDefault(Redacted.make("")));
    if (Redacted.value(token) === "") return OtlpExporter.layerFlusher;
    const dataset = yield* Config.String("AXIOM_DATASET");
    const stage = yield* Config.String("STAGE").pipe(Config.withDefault("dev"));
    const version = yield* Config.String("ARXIVV_VERSION").pipe(Config.withDefault("0.0.0"));
    return OtlpTracer.layer({
      url: "https://api.axiom.co/v1/traces",
      headers: { Authorization: `Bearer ${Redacted.value(token)}`, "X-Axiom-Dataset": dataset },
      resource: {
        serviceName: "arxivv-pipeline",
        serviceVersion: version,
        attributes: { stage, version },
      },
    }).pipe(Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]));
  }),
);

/** Resolve the gate stub per acquire so no I/O object outlives the invocation that made it. */
const gateLayer = (namespace: DurableObjectNamespace) =>
  ArxivGate.layerDurableObject(
    {
      fetch: (input, init) =>
        namespace.get(namespace.idFromName(ARXIV_GATE_NAME)).fetch(input, init),
    },
    "build",
  );

export const makeRuntime = (env: PipelineEnv, overrides: RuntimeOverrides = {}) => {
  const http = FetchHttpClient.layer.pipe(
    Layer.provide(
      overrides.fetch === undefined
        ? Layer.empty
        : Layer.succeed(FetchHttpClient.Fetch, overrides.fetch),
    ),
  );
  return ManagedRuntime.make(
    Layer.mergeAll(
      Papers.layer(env.PAPERS),
      overrides.db ?? Db.layerFromConnectionString(env.DB.connectionString),
      Arxiv.layer.pipe(Layer.provide([overrides.gate ?? gateLayer(env.ARXIV_GATE), http])),
      Claude.layer({
        ...(overrides.fetch === undefined ? {} : { fetch: overrides.fetch }),
        ...(overrides.claudeMaxRetries === undefined
          ? {}
          : { maxRetries: overrides.claudeMaxRetries }),
      }),
      Telemetry,
    ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))),
  );
};

export type PipelineRuntime = ReturnType<typeof makeRuntime>;
