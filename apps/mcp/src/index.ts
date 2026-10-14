import type { McpEnv } from "@arxivv/infra/env";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Config, ConfigProvider, Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpExporter, OtlpSerialization, OtlpTracer } from "effect/observability";
import { Hono } from "hono";
import { ClientIp, Edge } from "./edge.ts";
import { makeServer } from "./tools.ts";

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
        serviceName: "arxivv-mcp",
        serviceVersion: version,
        attributes: { stage, version },
      },
    }).pipe(Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]));
  }),
);

const makeRuntime = (env: McpEnv) =>
  ManagedRuntime.make(
    Layer.mergeAll(Edge.layer(env.EDGE), Telemetry).pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
    ),
  );

const makeIsolate = (env: McpEnv) => {
  const runtime = makeRuntime(env);
  const handler = createMcpHandler(
    ({ requestInfo }) => {
      const ip = requestInfo?.headers.get("cf-connecting-ip") ?? undefined;
      return makeServer(
        (effect) => runtime.runPromise(Effect.provideService(effect, ClientIp, ip)),
        env.ARXIVV_VERSION,
      );
    },
    { responseMode: "json" },
  );
  return { runtime, handler };
};

let isolate: ReturnType<typeof makeIsolate> | undefined;

const problem = (status: number, code: string, title: string, detail?: string) =>
  Response.json(
    {
      type: `https://arxivv.org/errors/${code}`,
      title,
      status,
      code,
      ...(detail === undefined ? {} : { detail }),
    },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

const app = new Hono<{ Bindings: McpEnv }>();

app.get("/health", (c) => c.json({ ok: true, version: c.env.ARXIVV_VERSION }));

// No per-IP limit here: McpEnv has no RATE_LIMIT binding; the edge limits per forwarded IP (decision 25).
app.all("/mcp", async (c) => {
  const { runtime, handler } = (isolate ??= makeIsolate(c.env));
  const response = await handler.fetch(c.req.raw);
  c.executionCtx.waitUntil(
    runtime.runPromise(OtlpExporter.Flusher.use((flusher) => flusher.flush)),
  );
  return response;
});

app.notFound((c) => problem(404, "not-found", "Not Found", `No route for ${c.req.path}`));

export default { fetch: app.fetch } satisfies ExportedHandler<McpEnv>;
