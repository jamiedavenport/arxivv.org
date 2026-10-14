import { ArxivGate } from "@arxivv/arxiv";
import { BUILDER_VERSION } from "@arxivv/tree";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { outputSchema, HaikuFields, SonnetFields } from "../src/claude/schemas.ts";
import { PROMPT_VERSION } from "../src/claude/prompts.ts";
import { makeHandler } from "../src/index.ts";
import {
  HAIKU_OUTPUT,
  SONNET_OUTPUT,
  makeBatch,
  makeFakeDb,
  makeFakeHttp,
  paperRow,
  pipelineEnv,
  storedTree,
  versionRow,
} from "./fakes.ts";

const setup = (id: string) => {
  const http = makeFakeHttp();
  const db = makeFakeDb([paperRow(id)], [versionRow(id)]);
  const handler = makeHandler({
    db: db.layer,
    gate: ArxivGate.layerNoop,
    fetch: http.fetch,
    claudeMaxRetries: 0,
  });
  const run = async (bodies: ReadonlyArray<{ body: unknown; attempts?: number }>) => {
    const { batch, records } = makeBatch(bodies);
    const ctx = createExecutionContext();
    await handler.queue(batch, pipelineEnv, ctx);
    await waitOnExecutionContext(ctx);
    return records;
  };
  return { http, db, run };
};

const getJson = async (key: string): Promise<any> => {
  const object = await pipelineEnv.PAPERS.get(key);
  return object === null ? undefined : object.json();
};

describe("consumer", () => {
  it("acks a poison message without retrying", async () => {
    const { run, http } = setup("1000.00001");
    const [record] = await run([{ body: { type: "explode", idv: "nope" } }]);
    expect(record).toEqual({ acked: true, retry: undefined });
    expect(http.requests).toHaveLength(0);
  });
});

describe("mirror-assets", () => {
  it("stores missing images and skips existing ones", async () => {
    const idv = "1706.03762v1";
    const root = "papers/1706.03762/v1";
    await pipelineEnv.PAPERS.put(`${root}/tree.json`, JSON.stringify(storedTree(idv)));
    await pipelineEnv.PAPERS.put(`${root}/raw/html/assets/Figures/heads.png`, "existing");
    const { run, http } = setup("1706.03762");

    const [record] = await run([{ body: { type: "mirror-assets", idv } }]);

    expect(record).toEqual({ acked: true, retry: undefined });
    expect(http.requests.map((r) => r.url).toSorted()).toEqual([
      "https://arxiv.org/html/1706.03762v1/Figures/attention.png",
      "https://arxiv.org/html/1706.03762v1/Figures/model.png",
    ]);
    const stored = await Promise.all(
      ["model", "attention"].map(async (name) => {
        const object = await pipelineEnv.PAPERS.get(`${root}/raw/html/assets/Figures/${name}.png`);
        return {
          type: object?.httpMetadata?.contentType,
          bytes: [...new Uint8Array(await object!.arrayBuffer())],
        };
      }),
    );
    expect(stored).toEqual([
      { type: "image/png", bytes: [137, 80, 78, 71] },
      { type: "image/png", bytes: [137, 80, 78, 71] },
    ]);
    expect(
      await (await pipelineEnv.PAPERS.get(`${root}/raw/html/assets/Figures/heads.png`))?.text(),
    ).toBe("existing");
  });

  it("fails permanently when the tree is missing", async () => {
    const { run } = setup("1706.00002");
    const [record] = await run([{ body: { type: "mirror-assets", idv: "1706.00002v1" } }]);
    expect(record).toEqual({ acked: true, retry: undefined });
  });
});

describe("enrich", () => {
  it("builds cached structured-output requests, writes ready and is idempotent", async () => {
    const id = "2001.00001";
    const root = `papers/${id}/v1`;
    await pipelineEnv.PAPERS.put(`${root}/tree.json`, JSON.stringify(storedTree(`${id}v1`)));
    await pipelineEnv.PAPERS.put(
      `${root}/inferred.json`,
      JSON.stringify({ status: "pending", queuedAt: "2026-10-14T00:00:00Z" }),
    );
    const { run, http, db } = setup(id);

    const [record] = await run([{ body: { type: "enrich", idv: `${id}v1` } }]);
    expect(record).toEqual({ acked: true, retry: undefined });

    const calls = http.requests
      .filter((r) => r.url.startsWith("https://api.anthropic.com/v1/messages"))
      .map((r) => ({ url: r.url, headers: r.headers, body: JSON.parse(r.text) }));
    expect(calls).toHaveLength(2);
    const haiku = calls.find((r) => r.body.model === "claude-haiku-4-5")!;
    const sonnet = calls.find((r) => r.body.model === "claude-sonnet-5-5")!;

    for (const [call, schema] of [
      [haiku, outputSchema(HaikuFields)],
      [sonnet, outputSchema(SonnetFields)],
    ] as const) {
      expect(call.headers.get("x-api-key")).toBe("sk-ant-test");
      expect(call.body.output_config.format).toEqual({ type: "json_schema", schema });
      expect(call.body.output_config.format.schema.additionalProperties).toBe(false);
      expect(call.body.thinking).toBeUndefined();
      const [paper, instruction] = call.body.messages[0].content;
      expect(paper.cache_control).toEqual({ type: "ephemeral" });
      expect(paper.text).toMatch(/^<paper>\n---\narxiv: /u);
      expect(paper.text).toContain('\ndate: "2017-06-12"\n');
      expect(paper.text).toContain("# Attention Is All You Need");
      expect(paper.text).toContain("28.4 BLEU");
      expect(instruction.cache_control).toBeUndefined();
    }
    expect(haiku.body.max_tokens).toBe(8192);
    expect(haiku.body.fallbacks).toBeUndefined();
    expect(haiku.body.output_config.effort).toBeUndefined();
    expect(haiku.headers.get("anthropic-beta")).toBeNull();
    expect(sonnet.body.fallbacks).toBe("default");
    expect(sonnet.body.output_config.effort).toBe("low");
    expect(sonnet.headers.get("anthropic-beta")).toBe("server-side-fallback-2026-07-01");
    expect(haiku.body.messages[0].content[0].text).toBe(sonnet.body.messages[0].content[0].text);

    const inferred = await getJson(`${root}/inferred.json`);
    expect(inferred).toMatchObject({
      status: "ready",
      promptVersion: PROMPT_VERSION,
      models: [
        {
          model: "claude-haiku-4-5",
          fields: ["tldr", "contributions", "paperType", "entities", "artifacts"],
        },
        { model: "claude-sonnet-5-5", fields: ["results"] },
      ],
      fields: { ...HAIKU_OUTPUT, ...SONNET_OUTPUT },
    });
    expect(db.calls).toEqual([
      {
        method: "markInferredStatus",
        args: [
          id,
          1,
          "ready",
          { model: "claude-haiku-4-5+claude-sonnet-5-5", prompt: PROMPT_VERSION },
        ],
      },
    ]);

    const [again] = await run([{ body: { type: "enrich", idv: `${id}v1` } }]);
    expect(again).toEqual({ acked: true, retry: undefined });
    expect(http.requests).toHaveLength(2);
    expect(db.calls).toHaveLength(1);
  });

  it("retries with backoff on a Claude 500 and records failure on the last attempt", async () => {
    const id = "2001.00002";
    const root = `papers/${id}/v1`;
    await pipelineEnv.PAPERS.put(`${root}/tree.json`, JSON.stringify(storedTree(`${id}v1`)));
    const { run, http, db } = setup(id);
    http.anthropicStatus = 500;

    const [first, second] = await run([
      { body: { type: "enrich", idv: `${id}v1` }, attempts: 1 },
      { body: { type: "enrich", idv: `${id}v1` }, attempts: 2 },
    ]);
    expect(first).toEqual({ acked: false, retry: { delaySeconds: 30 } });
    expect(second).toEqual({ acked: false, retry: { delaySeconds: 60 } });
    expect(await getJson(`${root}/inferred.json`)).toBeUndefined();
    expect(db.calls).toEqual([]);

    const [last] = await run([{ body: { type: "enrich", idv: `${id}v1` }, attempts: 3 }]);
    expect(last).toEqual({ acked: true, retry: undefined });
    expect(await getJson(`${root}/inferred.json`)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("500"),
    });
    expect(db.calls).toEqual([
      { method: "markInferredStatus", args: [id, 1, "failed", { prompt: PROMPT_VERSION }] },
    ]);
  });

  it("acks with a warning when the tree is missing", async () => {
    const { run, http } = setup("2001.00003");
    const [record] = await run([{ body: { type: "enrich", idv: "2001.00003v1" } }]);
    expect(record).toEqual({ acked: true, retry: undefined });
    expect(http.requests).toHaveLength(0);
  });
});

describe("rebuild", () => {
  const html = `<html><body><article class="ltx_document">
<h1 class="ltx_title ltx_title_document">Rebuilt</h1>
<section class="ltx_section" id="S1"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag ltx_tag_section">1 </span>Intro</h2>
<div class="ltx_para" id="S1.p1"><p class="ltx_p">Hello world.</p></div></section>
</article></body></html>`;

  it("skips a tree built by the current builder", async () => {
    const id = "3001.00001";
    const root = `papers/${id}/v1`;
    await pipelineEnv.PAPERS.put(`${root}/tree.json`, JSON.stringify(storedTree(`${id}v1`)));
    await pipelineEnv.PAPERS.put(`${root}/raw/html/index.html`, html);
    const { run, db } = setup(id);

    const [record] = await run([{ body: { type: "rebuild", idv: `${id}v1` } }]);
    expect(record).toEqual({ acked: true, retry: undefined });
    expect(db.calls).toEqual([]);
    expect((await getJson(`${root}/tree.json`)).builtAt).toBe("2026-10-14T00:00:00Z");
  });

  it("rebuilds an older tree from raw HTML", async () => {
    const id = "3001.00002";
    const root = `papers/${id}/v1`;
    await pipelineEnv.PAPERS.put(
      `${root}/tree.json`,
      JSON.stringify(storedTree(`${id}v1`, "0.0.0")),
    );
    await pipelineEnv.PAPERS.put(`${root}/raw/html/index.html`, html);
    const { run, db } = setup(id);

    const [record] = await run([{ body: { type: "rebuild", idv: `${id}v1` } }]);
    expect(record).toEqual({ acked: true, retry: undefined });
    const tree = await getJson(`${root}/tree.json`);
    expect(tree).toMatchObject({
      schema: 1,
      idv: `${id}v1`,
      builder: BUILDER_VERSION,
      source: "arxiv-html",
    });
    expect(tree.document.body[0]).toMatchObject({ type: "section", id: "S1" });
    expect(db.calls).toEqual([
      {
        method: "markTreeStatus",
        args: [
          id,
          1,
          "ready",
          { builder: BUILDER_VERSION, source: "arxiv-html", quality: tree.quality.score },
        ],
      },
    ]);
  });
});
