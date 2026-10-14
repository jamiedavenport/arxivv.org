import { Arxiv, ArxivGate, type GateBucket, type GateStub } from "@arxivv/arxiv";
import { Db } from "@arxivv/db";
import type { EdgeEnv } from "@arxivv/infra/env";
import { Config, ConfigProvider, Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpExporter, OtlpLogger, OtlpSerialization, OtlpTracer } from "effect/observability";
import { Jobs } from "./services/jobs.ts";
import { Builder } from "./services/paper.ts";
import { Storage } from "./services/storage.ts";

const Telemetry = Layer.unwrap(
  Effect.gen(function* () {
    const token = yield* Config.Redacted("AXIOM_TOKEN").pipe(Config.withDefault(Redacted.make("")));
    if (Redacted.value(token) === "") return OtlpExporter.layerFlusher;
    const dataset = yield* Config.String("AXIOM_DATASET");
    const stage = yield* Config.String("STAGE").pipe(Config.withDefault("dev"));
    const version = yield* Config.String("ARXIVV_VERSION").pipe(Config.withDefault("0.0.0"));
    const options = {
      headers: { Authorization: `Bearer ${Redacted.value(token)}`, "X-Axiom-Dataset": dataset },
      resource: {
        serviceName: "arxivv-edge",
        serviceVersion: version,
        attributes: { stage, version },
      },
    };
    return Layer.mergeAll(
      OtlpTracer.layer({ url: "https://api.axiom.co/v1/traces", ...options }),
      OtlpLogger.layer({ url: "https://api.axiom.co/v1/logs", ...options }),
    ).pipe(Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]));
  }),
);

/** Late-bound `fetch`, so the runtime always uses the current global (and tests can stub it). */
const HttpClientLive = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch, (input, init) => globalThis.fetch(input, init)),
  ),
);

/** Fresh stub per call: Durable Object stubs must not outlive the request that made them. */
export const gateStub = (env: EdgeEnv): GateStub => ({
  fetch: (input, init) => env.ARXIV_GATE.getByName("global").fetch(input, init),
});

export const gateLayer = (env: EdgeEnv, bucket: GateBucket) =>
  ArxivGate.layerDurableObject(gateStub(env), bucket);

let dbOverride: Layer.Layer<Db> | undefined;

const dbLayer = (env: EdgeEnv): Layer.Layer<Db> =>
  dbOverride ?? Layer.suspend(() => Db.layerFromConnectionString(env.DB.connectionString));

const makeLayer = (env: EdgeEnv) =>
  Layer.mergeAll(
    Storage.layer(env.PAPERS),
    Builder.layer(env.PAPER_BUILDER),
    Jobs.layer(env.JOBS),
    dbLayer(env),
    Arxiv.layer.pipe(Layer.provide([gateLayer(env, "build"), HttpClientLive])),
    Telemetry,
  ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

export type EdgeServices = Layer.Success<ReturnType<typeof makeLayer>>;
export type EdgeRuntime = ManagedRuntime.ManagedRuntime<
  EdgeServices,
  Layer.Error<ReturnType<typeof makeLayer>>
>;

let runtime: EdgeRuntime | undefined;

/** One memoised runtime per isolate, shared by the Worker and its Durable Objects. */
export const getRuntime = (env: EdgeEnv): EdgeRuntime =>
  (runtime ??= ManagedRuntime.make(makeLayer(env)));

/** Swap the `Db` layer (tests; Hyperdrive is not available in Miniflare). */
export const setDbLayer = (layer: Layer.Layer<Db> | undefined) => {
  dbOverride = layer;
  const previous = runtime;
  runtime = undefined;
  return previous?.dispose();
};

export const flush = (env: EdgeEnv) =>
  getRuntime(env).runPromise(OtlpExporter.Flusher.use((flusher) => flusher.flush));
