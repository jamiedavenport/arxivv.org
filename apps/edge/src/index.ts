import { upstreamHost, userAgent } from "@arxivv/arxiv";
import type { EdgeEnv } from "@arxivv/infra/env";
import { Cause, Effect, Option, type Tracer } from "effect";
import { Hono, type Context } from "hono";
import { scheduled } from "./harvest.ts";
import { errorHeaders, handlePaper } from "./http/handler.ts";
import { listPapers } from "./http/papers.ts";
import { ApiError, problem, problemResponse } from "./http/problems.ts";
import { forward, proxyToArxiv } from "./http/proxy.ts";
import { matchRoute } from "./http/routes.ts";
import { openApiDocument } from "./openapi.ts";
import { flush, gateLayer, getRuntime, type EdgeServices } from "./runtime.ts";

export { ArxivGate } from "./durable/arxiv-gate.ts";
export { PaperBuilder } from "./durable/paper-builder.ts";

type AppEnv = { Bindings: EdgeEnv; Variables: { span: Tracer.Span | undefined } };

/** Service-binding requests (from MCP) carry no `cf-connecting-ip`; trust the forwarded IP only then. */
const clientIp = (c: Context<AppEnv>) =>
  c.req.header("cf-connecting-ip") ?? c.req.header("x-arxivv-client-ip") ?? "unknown";

const errorResponse = (error: ApiError, instance: string, headers?: Record<string, string>) =>
  problemResponse(problem(error.code, error.detail, instance), { ...errorHeaders, ...headers });

/** Run an Effect handler under the request span; `ApiError`s become problem+json. */
const run = (c: Context<AppEnv>, effect: Effect.Effect<Response, ApiError, EdgeServices>) => {
  const span = c.get("span");
  const instance = new URL(c.req.url).pathname;
  return getRuntime(c.env).runPromise(
    effect.pipe(
      Effect.catchTag("ApiError", (error) => Effect.succeed(errorResponse(error, instance))),
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logError("Unhandled error", Cause.pretty(cause)),
          errorResponse(new ApiError({ code: "build-failed", detail: "Internal error" }), instance),
        ),
      ),
      span === undefined ? (e) => e : Effect.withParentSpan(span),
    ),
  );
};

const INDEPENDENCE_NOTICE =
  "arXivv is an independent experiment and is not affiliated with, endorsed by, or operated by arXiv or Cornell University. The name was chosen for convenience: swap one letter in an arXiv URL. arXiv is a registered trademark of Cornell University.";

const LLMS_TXT = `# arXivv

> The missing data layer for arXiv, built for AI and LLMs.

${INDEPENDENCE_NOTICE}

One rule for our formats: \`/<paper>.<format>\` with format \`md\`, \`json\` or \`txt\`,
e.g. https://arxivv.org/1706.03762.md or https://arxivv.org/1706.03762v7.json.
Parts: \`/<paper>/metadata.json\` (never builds), \`/<paper>/outline.json\`, \`/<paper>/sections/<anchor>.md\`,
\`/<paper>/references.json\`, \`/<paper>/figures.json\`, \`/<paper>/figures/<anchor>.json\`.
Discovery: \`/papers.json?from=YYYY-MM-DD&to=YYYY-MM-DD\` lists papers first submitted in that range,
newest first, with arXiv metadata and abstracts (optional \`category\`, \`limit\`, \`cursor\`).
Every other arXiv path works unchanged (drop-in proxy).

- Docs: https://docs.arxivv.org
- Full docs for LLMs: https://docs.arxivv.org/llms-full.txt
- OpenAPI: https://arxivv.org/openapi.json
- MCP: https://arxivv.org/mcp
`;

const DOCS_URL = "https://docs.arxivv.org/";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  const ip = clientIp(c);
  const ua = c.req.header("user-agent") ?? "";
  await getRuntime(c.env).runPromise(
    Effect.gen(function* () {
      const span = Option.getOrUndefined(yield* Effect.option(Effect.currentSpan));
      c.set("span", span);
      yield* Effect.promise(() => next());
      span?.attribute("http.response.status_code", c.res.status);
      yield* Effect.logInfo("request").pipe(
        Effect.annotateLogs({
          "client.address": ip,
          "user_agent.original": ua,
          "http.request.method": c.req.method,
          "url.path": url.pathname,
          "http.response.status_code": c.res.status,
        }),
      );
    }).pipe(
      Effect.withSpan("http.request", {
        kind: "server",
        attributes: {
          "http.request.method": c.req.method,
          "url.path": url.pathname,
          "server.address": url.hostname,
          "client.address": ip,
          "user_agent.original": ua,
        },
      }),
    ),
  );
  c.executionCtx.waitUntil(flush(c.env));
});

app.use("*", async (c, next) => {
  // Service-binding requests (no `cf-connecting-ip`) come from our own Workers and were
  // already rate limited at ingress; limiting them again would share one key across users.
  const ingress = c.req.header("cf-connecting-ip") !== undefined;
  const outcome = ingress
    ? await c.env.RATE_LIMIT.limit({ key: clientIp(c) }).catch(() => ({ success: true }))
    : { success: true };
  if (!outcome.success) {
    return errorResponse(
      new ApiError({ code: "rate-limited", detail: "Too many requests; retry in a minute" }),
      new URL(c.req.url).pathname,
      { "Retry-After": "60" },
    );
  }
  await next();
  return undefined;
});

app.get("*", async (c, next) => {
  const url = new URL(c.req.url);
  const match = matchRoute(url.pathname);
  if (match === undefined) return next();
  const span = c.get("span");
  const runtime = getRuntime(c.env);
  return run(
    c,
    handlePaper(
      {
        url,
        prefer: c.req.header("prefer"),
        annotate: (attributes) => {
          for (const [key, value] of Object.entries(attributes)) span?.attribute(key, value);
        },
        background: (effect) => c.executionCtx.waitUntil(runtime.runPromise(Effect.ignore(effect))),
      },
      match,
    ),
  );
});

app.get("/papers.json", (c) => run(c, listPapers(new URL(c.req.url))));

const mcp = (c: Context<AppEnv>) =>
  c.env.MCP_URL === ""
    ? errorResponse(
        new ApiError({ code: "not-found", detail: "MCP is not enabled here" }),
        c.req.path,
      )
    : run(c, forward(c.req.raw, c.env.MCP_URL));
app.all("/mcp", mcp);
app.all("/mcp/*", mcp);

app.get("/openapi.json", (c) =>
  c.json(openApiDocument(c.env.ARXIVV_VERSION), 200, { "Cache-Control": "public, max-age=3600" }),
);
app.get("/health", (c) => c.json({ ok: true, version: c.env.ARXIVV_VERSION }));

// The root of arxivv.org (and workers.dev) redirects to the docs; alias hosts keep proxying
// arXiv's root. `private`: Workers Cache ignores the hostname (decisions 54, 57).
app.get("/", async (c, next) => {
  if (upstreamHost(new URL(c.req.url).hostname) !== "arxiv.org") return next();
  return c.body(null, 302, { Location: DOCS_URL, "Cache-Control": "private, max-age=3600" });
});
app.get("/llms.txt", (c) =>
  c.text(LLMS_TXT, 200, {
    "Cache-Control": "public, max-age=3600",
    "Content-Type": "text/plain; charset=utf-8",
  }),
);

app.all("*", (c) =>
  run(
    c,
    proxyToArxiv(
      c.req.raw,
      userAgent({ version: c.env.ARXIVV_VERSION, contact: c.env.ARXIV_CONTACT }),
    ).pipe(Effect.provide(gateLayer(c.env, "proxy"))),
  ),
);

app.onError((error, c) =>
  errorResponse(
    new ApiError({ code: "build-failed", detail: `Internal error: ${error.message}` }),
    c.req.path,
  ),
);

export default {
  fetch: app.fetch,
  scheduled: async (controller, env, ctx) => {
    await getRuntime(env).runPromise(scheduled(controller, ctx));
    ctx.waitUntil(flush(env));
  },
} satisfies ExportedHandler<EdgeEnv>;
