import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Infisical from "alchemy/Infisical";
import * as Neon from "alchemy/Neon";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import rootPackage from "../../package.json" with { type: "json" };

// Relative paths resolve against the CLI's working directory, which is the
// repo root (`bun run alchemy` / `bun run deploy`).

const ARXIVV_VERSION =
  "version" in rootPackage && typeof rootPackage.version === "string"
    ? rootPackage.version
    : "0.1.0";
const COMPATIBILITY = { date: "2026-10-01", flags: ["nodejs_compat"] };
const OBSERVABILITY = { enabled: true, logs: { enabled: true, invocationLogs: true } };

const telemetry = {
  AXIOM_TOKEN: Config.Redacted("AXIOM_TOKEN"),
  AXIOM_DATASET: Config.String("AXIOM_DATASET"),
};

const runtimeConfig = {
  ARXIVV_VERSION,
  ARXIV_CONTACT: "x@jxd.dev",
  ARXIV_GATE_RPS: "1",
  ARXIV_GATE_BURST: "4",
  ANTHROPIC_API_KEY: Config.Redacted("ANTHROPIC_API_KEY"),
  ...telemetry,
};

export const Zone = Cloudflare.Zone.Zone("zone", { name: "arxivv.org" }).pipe(
  Alchemy.AdoptPolicy.adopt(true),
);

/** Custom domains in prod only; dev serves on workers.dev. */
const prodDomain = (name: string, aliases?: string[]) =>
  Effect.gen(function* () {
    if ((yield* Alchemy.Stage) !== "prod") return {};
    const zone = yield* Zone;
    return { domain: { name, zoneId: zone.zoneId, ...(aliases ? { aliases } : {}) } };
  });

export const Papers = Cloudflare.R2.Bucket("papers");
export const Jobs = Cloudflare.Queues.Queue("jobs");
export const JobsDlq = Cloudflare.Queues.Queue("jobs-dlq");

export const Database = Effect.gen(function* () {
  const stage = yield* Alchemy.Stage;
  return yield* Neon.Project("neon", {
    name: `arxivv-${stage}`,
    region: "aws-eu-west-2",
    pgVersion: 17,
    historyRetentionSeconds: 21_600, // Neon free plan maximum (6 h)
    migrations: "packages/db/migrations",
  });
});

export const Hyperdrive = Effect.gen(function* () {
  const db = yield* Database;
  return yield* Cloudflare.Hyperdrive.Connection("hyperdrive", {
    origin: db.origin,
    dev: db.pooledOrigin,
    caching: { disabled: true }, // reads must see our own writes (status flags, latest version)
  });
});

export const Edge = Cloudflare.Worker(
  "edge",
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return {
      main: "apps/edge/src/index.ts",
      compatibility: COMPATIBILITY,
      observability: OBSERVABILITY,
      cache: { enabled: true, crossVersionCache: false }, // fresh response cache per deploy (decision 53)
      crons: ["0 4 * * *", "5 * * * *"], // daily harvest, backfill (apps/edge/src/harvest.ts)
      ...(yield* prodDomain("arxivv.org", [
        "export.arxivv.org",
        "oaipmh.arxivv.org",
        "rss.arxivv.org",
      ])),
      env: {
        PAPERS: Papers,
        JOBS: Jobs,
        DB: Hyperdrive,
        RATE_LIMIT: Cloudflare.RateLimit("RATE_LIMIT", {
          namespaceId: stage === "prod" ? 1001 : 1002,
          simple: { limit: 60, period: 60 },
        }),
        PAPER_BUILDER: Cloudflare.DurableObject("PaperBuilder", { className: "PaperBuilder" }),
        ARXIV_GATE: Cloudflare.DurableObject("ArxivGate", { className: "ArxivGate" }),
        STAGE: stage,
        RATE_LIMIT_PER_MINUTE: "60",
        MCP_URL: stage === "prod" ? "https://mcp.arxivv.org" : "",
        ...runtimeConfig,
      },
    };
  }),
);

export const Pipeline = Cloudflare.Worker(
  "pipeline",
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    const edge = yield* Edge;
    return {
      main: "apps/pipeline/src/index.ts",
      compatibility: COMPATIBILITY,
      observability: OBSERVABILITY,
      env: {
        PAPERS: Papers,
        JOBS: Jobs,
        DB: Hyperdrive,
        PAPER_BUILDER: Cloudflare.DurableObject("PaperBuilder", {
          className: "PaperBuilder",
          scriptName: edge.workerName,
        }),
        ARXIV_GATE: Cloudflare.DurableObject("ArxivGate", {
          className: "ArxivGate",
          scriptName: edge.workerName,
        }),
        STAGE: stage,
        ...runtimeConfig,
      },
    };
  }),
);

export const Mcp = Cloudflare.Worker(
  "mcp",
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return {
      main: "apps/mcp/src/index.ts",
      compatibility: COMPATIBILITY,
      observability: OBSERVABILITY,
      ...(yield* prodDomain("mcp.arxivv.org")),
      env: {
        EDGE: Edge,
        STAGE: stage,
        ARXIVV_VERSION,
        ...telemetry,
      },
    };
  }),
);

export const Docs = Effect.gen(function* () {
  return yield* Cloudflare.Website.StaticSite("docs", {
    command: "bun run build",
    cwd: "apps/docs",
    outdir: "dist",
    assets: { htmlHandling: "drop-trailing-slash" },
    ...(yield* prodDomain("docs.arxivv.org")),
  });
});

export type EdgeEnv = Cloudflare.InferEnv<typeof Edge>;
export type PipelineEnv = Cloudflare.InferEnv<typeof Pipeline>;
export type McpEnv = Cloudflare.InferEnv<typeof Mcp>;

export default Alchemy.Stack(
  "arxivv",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Neon.providers()),
    state: Cloudflare.state(),
    secrets: [
      Infisical.Secrets(({ stage }) => ({
        project: "arxivv",
        environment: stage === "prod" ? "prod" : "dev",
        path: "/",
      })),
    ],
  },
  Effect.gen(function* () {
    const edge = yield* Edge;
    const pipeline = yield* Pipeline;
    const mcp = yield* Mcp;
    const docs = yield* Docs;
    const jobs = yield* Jobs;
    const dlq = yield* JobsDlq;
    yield* Cloudflare.Queues.Consumer("jobs-consumer", {
      queueId: jobs.queueId,
      scriptName: pipeline.workerName,
      deadLetterQueue: dlq.queueName,
      settings: { batchSize: 5, maxConcurrency: 4, maxRetries: 3, maxWaitTimeMs: 5000 },
    });
    return {
      edge: edge.url,
      pipeline: pipeline.url,
      mcp: mcp.url,
      docs: docs.url,
    };
  }),
);
