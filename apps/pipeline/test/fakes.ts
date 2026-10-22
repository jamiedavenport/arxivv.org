import { Db, DbError, type PaperRow, type PaperVersionRow } from "@arxivv/db";
import { BUILDER_VERSION } from "@arxivv/tree";
import { env } from "cloudflare:workers";
import { Effect, Layer } from "effect";

export const pipelineEnv = env;

type Call = { readonly method: string; readonly args: ReadonlyArray<unknown> };

const unsupported = (operation: string) =>
  Effect.fail(new DbError({ operation, cause: new Error("not supported by the fake") }));

/** In-memory `Db`: rows in maps, every write recorded in `calls`. */
export const makeFakeDb = (
  papers: ReadonlyArray<PaperRow>,
  versions: ReadonlyArray<PaperVersionRow>,
) => {
  const paperRows = new Map(papers.map((p) => [p.id, p]));
  const versionRows = new Map(versions.map((v) => [`${v.id}v${v.version}`, { ...v }]));
  const calls: Array<Call> = [];
  const service = Db.of({
    getPaper: (id) => Effect.sync(() => paperRows.get(id)),
    getLatestVersion: (id) => Effect.sync(() => paperRows.get(id)?.latestVersion),
    listVersions: (id) =>
      Effect.sync(() =>
        [...versionRows.values()]
          .filter((v) => v.id === id)
          .toSorted((a, b) => a.version - b.version),
      ),
    listPapers: () => unsupported("listPapers"),
    upsertFromOai: () => unsupported("upsertFromOai"),
    upsertManyFromOai: () => unsupported("upsertManyFromOai"),
    markTreeStatus: (id, version, status, info) =>
      Effect.sync(() => {
        calls.push({ method: "markTreeStatus", args: [id, version, status, info] });
        const row = versionRows.get(`${id}v${version}`);
        if (row !== undefined) row.treeStatus = status;
      }),
    markInferredStatus: (id, version, status, info) =>
      Effect.sync(() => {
        calls.push({ method: "markInferredStatus", args: [id, version, status, info] });
        const row = versionRows.get(`${id}v${version}`);
        if (row !== undefined) row.inferredStatus = status;
      }),
    recordHarvestRun: () => unsupported("recordHarvestRun"),
    completedHarvestDays: () => unsupported("completedHarvestDays"),
    finishHarvestRun: () => unsupported("finishHarvestRun"),
  });
  return { calls, versionRows, layer: Layer.succeed(Db, service) };
};

export const paperRow = (id: string): PaperRow => ({
  id,
  latestVersion: 1,
  title: "Attention Is All You Need",
  authors: "Ashish Vaswani, Noam Shazeer",
  abstract: "We propose the Transformer.",
  categories: ["cs.CL", "cs.LG"],
  primaryCategory: "cs.CL",
  license: null,
  doi: null,
  journalRef: null,
  comments: null,
  reportNo: null,
  submitter: null,
  harvestedAt: new Date("2026-10-01T00:00:00Z"),
  updatedAt: new Date("2026-10-01T00:00:00Z"),
});

export const versionRow = (id: string, version = 1): PaperVersionRow => ({
  id,
  version,
  submittedAt: new Date("2017-06-12T17:57:34Z"),
  sourceType: null,
  size: null,
  treeStatus: "ready",
  treeBuiltAt: null,
  treeBuilder: null,
  treeSource: null,
  quality: null,
  inferredStatus: "pending",
  inferredAt: null,
  inferredModel: null,
  inferredPrompt: null,
});

const text = (value: string) => [{ type: "text" as const, text: value }];

export const storedTree = (idv: string, builder = BUILDER_VERSION) => ({
  schema: 1,
  idv,
  builder,
  source: "arxiv-html",
  builtAt: "2026-10-14T00:00:00Z",
  quality: {
    score: 1,
    stats: {
      errors: 0,
      sections: 2,
      paragraphs: 2,
      mathNodes: 0,
      mathWithoutLatex: 0,
      cites: 0,
      unresolvedCites: 0,
      figures: 3,
      figuresWithoutImages: 0,
    },
  },
  document: {
    title: text("Attention Is All You Need"),
    authors: [{ name: "Ashish Vaswani" }],
    abstract: [{ type: "paragraph", content: text("We propose the Transformer.") }],
    body: [
      {
        type: "section",
        id: "S1",
        level: 1,
        number: "1",
        title: text("Results"),
        children: [
          {
            type: "paragraph",
            id: "S1.p1",
            content: text("The big model reaches 28.4 BLEU on WMT 2014 EN-DE."),
          },
          {
            type: "figure",
            id: "S1.F1",
            number: "1",
            caption: text("The Transformer."),
            images: [{ src: "Figures/model.png" }],
            children: [
              {
                type: "figure",
                id: "S1.F1.sf1",
                caption: text("Attention."),
                images: [{ src: "Figures/attention.png" }, { src: "Figures/model.png" }],
              },
            ],
          },
        ],
      },
    ],
    appendices: [
      {
        type: "section",
        id: "A1",
        level: 1,
        title: text("Appendix"),
        children: [
          {
            type: "figure",
            id: "A1.F1",
            caption: text("Heads."),
            images: [{ src: "Figures/heads.png" }],
          },
        ],
      },
    ],
    bibliography: [],
    footnotes: [],
  },
});

export interface Recorded {
  acked: boolean;
  retry: QueueRetryOptions | undefined;
}

export const makeBatch = (bodies: ReadonlyArray<{ body: unknown; attempts?: number }>) => {
  const records: Array<Recorded> = [];
  const messages = bodies.map(({ body, attempts = 1 }, i): Message => {
    const record: Recorded = { acked: false, retry: undefined };
    records.push(record);
    return {
      id: `m${i}`,
      timestamp: new Date(),
      body,
      attempts,
      ack: () => {
        record.acked = true;
      },
      retry: (options) => {
        record.retry = options ?? {};
      },
    };
  });
  const batch: MessageBatch = {
    queue: "jobs",
    messages,
    metadata: { metrics: { backlogCount: messages.length, backlogBytes: 0 } },
    ackAll: () => undefined,
    retryAll: () => undefined,
  };
  return { batch, records };
};

export interface FakeHttp {
  readonly requests: Array<{ url: string; headers: Headers; text: string }>;
  anthropicStatus: number;
  readonly fetch: typeof fetch;
}

export const HAIKU_OUTPUT = {
  tldr: "The Transformer replaces recurrence with attention.",
  contributions: ["Introduces the Transformer."],
  paperType: "method",
  entities: {
    tasks: ["machine translation"],
    methods: ["multi-head attention"],
    datasets: ["WMT 2014 English-German"],
    metrics: ["BLEU"],
    models: ["Transformer (big)"],
  },
  artifacts: [{ kind: "code", url: "https://github.com/tensorflow/tensor2tensor" }],
};

export const SONNET_OUTPUT = {
  results: [{ benchmark: "WMT 2014 EN-DE", metric: "BLEU", value: "28.4" }],
};

export const makeFakeHttp = (): FakeHttp => {
  const state: FakeHttp = {
    requests: [],
    anthropicStatus: 200,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const raw = request.method === "POST" ? await request.clone().text() : "";
      state.requests.push({ url: request.url, headers: request.headers, text: raw });
      const body: unknown = raw === "" ? undefined : JSON.parse(raw);
      if (url.hostname === "arxiv.org") {
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { "content-type": "image/png" },
        });
      }
      if (url.hostname === "api.anthropic.com" && url.pathname === "/v1/messages") {
        if (state.anthropicStatus !== 200) {
          return Response.json(
            { type: "error", error: { type: "api_error", message: "Internal server error" } },
            { status: state.anthropicStatus },
          );
        }
        const model =
          typeof body === "object" &&
          body !== null &&
          "model" in body &&
          typeof body.model === "string"
            ? body.model
            : "";
        const output = model === "claude-haiku-4-5" ? HAIKU_OUTPUT : SONNET_OUTPUT;
        return Response.json({
          id: `msg_${state.requests.length}`,
          type: "message",
          role: "assistant",
          model,
          content: [
            ...(model === "claude-sonnet-5-5"
              ? [{ type: "thinking", thinking: "", signature: "sig" }]
              : []),
            { type: "text", text: JSON.stringify(output) },
          ],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 12,
            output_tokens: 34,
            cache_creation_input_tokens: 5000,
            cache_read_input_tokens: 0,
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
  };
  return state;
};
