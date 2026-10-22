import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKFILL_CRON, COVERAGE_FROM, DAILY_CRON } from "../src/harvest.ts";
import worker from "../src/index.ts";
import { BODY_NAMES } from "../src/openapi.ts";
import { setDbLayer } from "../src/runtime.ts";
import { makeFakeArxiv, makeFakeDb } from "./fakes.ts";

const fakeDb = makeFakeDb();
const arxiv = makeFakeArxiv();
let ipCounter = 0;

const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(`https://arxivv.org${path}`, {
    headers: { "cf-connecting-ip": `10.0.0.${++ipCounter % 250}`, ...headers },
  });

/** A service-binding request: no `cf-connecting-ip`, only the forwarded client IP. */
const viaBinding = (ip: string) =>
  exports.default.fetch("https://arxivv.org/health", { headers: { "X-Arxivv-Client-Ip": ip } });

/** The `n`th day of the harvest window, as `YYYY-MM-DD`. */
const day = (n: number) => new Date(Date.UTC(2026, 6, 24 + n)).toISOString().slice(0, 10);

const seedPaper = (id: string, categories: string[], submitted: number[]) =>
  fakeDb.service.upsertFromOai({
    id,
    title: `Paper ${id}`,
    authors: "Ada Lovelace, Alan Turing",
    abstract: `Abstract of ${id}.`,
    categories,
    versions: submitted.map((at, i) => ({
      version: i + 1,
      submittedAt: new Date(at),
      ...(id === "2609.00003" && i === 1 ? { sourceType: "I", size: "0kb" } : {}),
    })),
  });

/** Run the scheduled handler; returns the purge spy and the ListRecords requests it made. */
const schedule = async (cron: string, scheduledTime: number) => {
  const purge = vi.fn<CacheContext["purge"]>(async () => ({ success: true, errors: [] }));
  const ctx = createExecutionContext();
  Object.defineProperty(ctx, "cache", { value: { purge, invalidate: purge } });
  const before = arxiv.received.length;
  await worker.scheduled(createScheduledController({ scheduledTime, cron }), env, ctx);
  await waitOnExecutionContext(ctx);
  const list = arxiv.received.slice(before).filter((r) => r.url.includes("verb=ListRecords"));
  return { purge, list };
};

beforeAll(async () => {
  await setDbLayer(fakeDb.layer);
});

afterAll(async () => {
  await setDbLayer(undefined);
});

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(arxiv.handler);
});

describe("papers", () => {
  it("builds /1706.03762v7.md on the first request, then serves it from R2", async () => {
    const res = await get("/1706.03762v7.md");
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("X-Arxivv-Schema")).toBe("1");
    expect(res.headers.get("X-Arxivv-Version")).toBe("7");
    expect(Number(res.headers.get("X-Arxivv-Quality"))).toBeGreaterThan(0.8);
    expect(res.headers.get("X-Arxivv-Source")).toBe("arxiv-html");
    expect(res.headers.get("Vary")).toBe("Prefer");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("Link")).toBeNull();
    expect(body).toMatch(/^---\narxiv: /u);
    expect(body).toContain('url: "https://arxiv.org/abs/1706.03762v7"');
    expect(body).toMatch(/\ndate: "\d{4}-\d{2}-\d{2}"\n/u);
    expect(body).toContain("# Attention Is All You Need");
    expect(arxiv.count("/html/1706.03762v7")).toBe(1);
    expect(arxiv.count("verb=GetRecord")).toBe(1);

    const stored = await env.PAPERS.get("papers/1706.03762/v7/tree.json");
    expect(stored).not.toBeNull();
    await stored?.body.cancel();
    expect(await env.PAPERS.head("papers/1706.03762/v7/raw/html/index.html")).not.toBeNull();
    expect(await env.PAPERS.head("papers/1706.03762/v7/raw/oai.json")).not.toBeNull();
    const inferred = await env.PAPERS.get("papers/1706.03762/v7/inferred.json");
    expect(await inferred?.json()).toMatchObject({ status: "pending" });
    expect(fakeDb.versions.get("1706.03762")?.find((v) => v.version === 7)?.treeStatus).toBe(
      "ready",
    );

    const again = await get("/1706.03762v7.md");
    expect(await again.text()).toBe(body);
    expect(arxiv.count("/html/1706.03762v7")).toBe(1);
  });

  it("coalesces concurrent first requests into one build", async () => {
    const responses = await Promise.all([1, 2, 3].map(() => get("/1706.03762v5.json")));
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(arxiv.count("/html/1706.03762v5")).toBe(1);
  });

  it("resolves /1706.03762.json to the latest version", async () => {
    const res = await get("/1706.03762.json");
    const body: any = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Link")).toBe('</1706.03762v7.json>; rel="canonical"');
    expect(res.headers.get("Cache-Tag")).toBe("paper:1706.03762");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(res.headers.get("Retry-After")).toBe("10");
    expect(res.headers.get("X-Arxivv-Version")).toBe("7");
    expect(body).toMatchObject({
      schema: 1,
      id: "1706.03762",
      version: 7,
      latestVersion: 7,
      idv: "1706.03762v7",
      urls: {
        arxiv: { abs: "https://arxiv.org/abs/1706.03762v7" },
        arxivv: {
          md: "https://arxivv.org/1706.03762v7.md",
          outline: "https://arxivv.org/1706.03762v7/outline.json",
        },
      },
      metadata: { title: "Attention Is All You Need", primaryCategory: "cs.CL" },
      build: { source: "arxiv-html" },
      tokens: { method: "chars/4" },
      inferred: { status: "pending" },
    });
    expect(body.metadata.versions).toHaveLength(7);
    expect(body.tokens.approx).toBeGreaterThan(1000);
  });

  it("serves the outline, sections, references and figures", async () => {
    const outline = await get("/1706.03762v7/outline.json");
    const o: any = await outline.json();
    expect(outline.status).toBe(200);
    expect(o).toMatchObject({ idv: "1706.03762v7", inferred: { status: "pending" } });
    expect(o.sections.length).toBeGreaterThan(3);
    expect(o.authors).toContain("Ashish Vaswani");

    const byAlias = await get("/1706.03762v7/sections/S3.2.md");
    const bySlug = await get("/1706.03762v7/sections/attention.md");
    const byId = await get("/1706.03762v7/sections/S3.SS2.md");
    expect(byAlias.status).toBe(200);
    expect(byAlias.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const section = await byAlias.text();
    expect(section).toMatch(/^### 3\.2 Attention \{#S3\.SS2\}/u);
    expect(await bySlug.text()).toBe(section);
    expect(await byId.text()).toBe(section);

    const missing = await get("/1706.03762v7/sections/nope.md");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "not-found", status: 404 });

    const refs = await get("/1706.03762v7/references.json");
    const r: any = await refs.json();
    expect(r.idv).toBe("1706.03762v7");
    expect(r.references.length).toBeGreaterThan(30);

    const figs = await get("/1706.03762v7/figures.json");
    const f: any = await figs.json();
    expect(f.figures.length).toBeGreaterThan(0);
    expect(f.figures[0].images[0].url).toMatch(/^https:\/\/arxivv\.org\/1706\.03762v7\/assets\//u);
    expect(f.tables.length).toBeGreaterThan(0);

    const fig = await get("/1706.03762v7/figures/F1.json");
    const one: any = await fig.json();
    expect(fig.status).toBe(200);
    expect(one).toMatchObject({ id: f.figures[0].id, number: "1" });
    expect((await get("/1706.03762v7/figures/F99.json")).status).toBe(404);

    const text = await get("/1706.03762v7.txt");
    expect(text.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await text.text()).toContain("Attention Is All You Need");
  });

  it("streams mirrored assets and 404s until then", async () => {
    expect((await get("/1706.03762v7/assets/Figures/ModalNet-21.png")).status).toBe(404);
    await env.PAPERS.put("papers/1706.03762/v7/raw/html/assets/Figures/ModalNet-21.png", "png", {
      httpMetadata: { contentType: "image/png" },
    });
    const res = await get("/1706.03762v7/assets/Figures/ModalNet-21.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("Cache-Tag")).toBeNull();
    expect(new TextDecoder().decode(await res.arrayBuffer())).toBe("png");

    const latest = await get("/1706.03762/assets/Figures/ModalNet-21.png");
    expect(latest.status).toBe(200);
    expect(latest.headers.get("Cache-Control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    expect(latest.headers.get("Cache-Tag")).toBe("paper:1706.03762");
  });

  it("returns 202 + Location for ?async on an unbuilt version", async () => {
    const res = await get("/1706.03762v6.md?async");
    expect(res.status).toBe(202);
    expect(res.headers.get("Location")).toBe("https://arxivv.org/1706.03762v6.md?async");
    expect(res.headers.get("Retry-After")).toBe("5");
    expect(res.headers.get("Preference-Applied")).toBe("respond-async");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      status: "building",
      location: "https://arxivv.org/1706.03762v6.md?async",
    });
    await vi.waitFor(async () => {
      expect(await env.PAPERS.head("papers/1706.03762/v6/tree.json")).not.toBeNull();
    });
    const built = await get("/1706.03762v6.md", { Prefer: "respond-async" });
    expect(built.status).toBe(200);
    expect(built.headers.get("Preference-Applied")).toBeNull();
  });

  it("honours Prefer: wait=N", async () => {
    const started = Date.now();
    const res = await get("/1706.03762v7.json", { Prefer: "wait=1" });
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(res.headers.get("Preference-Applied")).toBe("wait=1");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Vary")).toBe("Prefer");
  });

  it("caches failed inferred fields briefly so re-enrichment shows up", async () => {
    await env.PAPERS.put(
      "papers/1706.03762/v7/inferred.json",
      JSON.stringify({ status: "failed", error: "boom", failedAt: "2026-10-14T00:00:00Z" }),
    );
    const res = await get("/1706.03762v7.json");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(res.headers.get("Retry-After")).toBeNull();
    expect(await res.json()).toMatchObject({ inferred: { status: "failed" } });
  });

  it("returns the ready inferred fields without pending caching", async () => {
    await env.PAPERS.put(
      "papers/1706.03762/v7/inferred.json",
      JSON.stringify({
        status: "ready",
        models: [{ model: "claude-haiku-4-5", fields: ["tldr"] }],
        promptVersion: "test",
        generatedAt: "2026-10-14T00:00:00Z",
        fields: {
          tldr: "Transformers.",
          contributions: ["Attention only"],
          paperType: "method",
          entities: { tasks: [], methods: [], datasets: [], metrics: [], models: [] },
          results: [],
          artifacts: [],
        },
      }),
    );
    const res = await get("/1706.03762v7/outline.json");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(await res.json()).toMatchObject({
      inferred: { status: "ready", tldr: "Transformers.", paperType: "method" },
    });
  });

  it("serves metadata.json without building, with build and inferred once built", async () => {
    const html = arxiv.count("/html/1706.03762v3");
    const unbuilt = await get("/1706.03762v3/metadata.json", { Prefer: "respond-async, wait=5" });
    const u: any = await unbuilt.json();
    expect(unbuilt.status).toBe(200);
    expect(unbuilt.headers.get("Content-Type")).toBe("application/json");
    expect(unbuilt.headers.get("X-Arxivv-Schema")).toBe("1");
    expect(unbuilt.headers.get("X-Arxivv-Version")).toBe("3");
    expect(unbuilt.headers.get("X-Arxivv-Quality")).toBeNull();
    expect(unbuilt.headers.get("Vary")).toBe("Prefer");
    expect(unbuilt.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(unbuilt.headers.get("Preference-Applied")).toBeNull();
    expect(unbuilt.headers.get("Retry-After")).toBeNull();
    expect(u).toMatchObject({
      schema: 1,
      id: "1706.03762",
      version: 3,
      latestVersion: 7,
      idv: "1706.03762v3",
      urls: { arxivv: { json: "https://arxivv.org/1706.03762v3.json" } },
      metadata: { title: "Attention Is All You Need" },
    });
    expect(u).not.toHaveProperty("build");
    expect(u).not.toHaveProperty("inferred");
    expect(arxiv.count("/html/1706.03762v3")).toBe(html);
    expect(await env.PAPERS.head("papers/1706.03762/v3/tree.json")).toBeNull();

    const built = await get("/1706.03762v7/metadata.json");
    expect(built.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(built.headers.get("X-Arxivv-Source")).toBe("arxiv-html");
    expect(await built.json()).toMatchObject({
      idv: "1706.03762v7",
      build: { source: "arxiv-html", quality: { score: expect.any(Number) } },
      inferred: { status: "ready", fields: { tldr: "Transformers." } },
    });

    const latest = await get("/1706.03762/metadata.json");
    expect(latest.headers.get("Link")).toBe('</1706.03762v7/metadata.json>; rel="canonical"');
    expect(latest.headers.get("Cache-Tag")).toBe("paper:1706.03762");
    expect(latest.headers.get("Cache-Control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    expect(await latest.json()).toMatchObject({ version: 7, build: {}, inferred: {} });
  });
});

describe("errors", () => {
  it("rejects invalid ids with 400 problem+json", async () => {
    const res = await get("/1706.037620.md");
    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await res.json()).toEqual({
      type: "https://arxivv.org/errors/invalid-id",
      title: "Invalid paper ID",
      status: 400,
      detail: "Not an arXiv identifier: 1706.037620",
      instance: "/1706.037620.md",
      code: "invalid-id",
    });
  });

  it("maps a version arXiv does not know to 404 and missing HTML to 422", async () => {
    const unknown = await get("/1706.03762v99.md");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: "not-found" });

    const noHtml = await get("/1706.03762v1.md");
    expect(noHtml.status).toBe(422);
    expect(await noHtml.json()).toMatchObject({
      type: "https://arxivv.org/errors/no-html",
      code: "no-html",
    });
    expect(fakeDb.versions.get("1706.03762")?.find((v) => v.version === 1)?.treeStatus).toBe(
      "failed",
    );

    const unknownPaper = await get("/2501.99999.md");
    expect(unknownPaper.status).toBe(404);
  });
});

describe("other routes", () => {
  it("proxies arXiv paths with our User-Agent", async () => {
    const res = await get("/abs/1706.03762", { "User-Agent": "client/1.0" });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Upstream")).toBe("fake-arxiv");
    expect(res.headers.get("X-Arxivv-Schema")).toBeNull();
    expect(await res.json()).toEqual({
      path: "/abs/1706.03762",
      ua: "arxivv/0.1.0-test (+https://arxivv.org; mailto:test@arxivv.org)",
      host: "arxiv.org",
    });
    const sent = arxiv.received.findLast((r) => r.url === "https://arxiv.org/abs/1706.03762");
    expect(sent?.headers["cf-connecting-ip"]).toBeUndefined();
  });

  it("serves /health, /llms.txt, /openapi.json and 404s /mcp without MCP_URL", async () => {
    expect(await (await get("/health")).json()).toEqual({ ok: true, version: "0.1.0-test" });
    expect(await (await get("/llms.txt")).text()).toContain("docs.arxivv.org");
    const spec: any = await (await get("/openapi.json")).json();
    expect(spec.openapi).toBe("3.1.0");
    expect(Object.keys(spec.paths)).toContain("/{idv}/sections/{anchor}.md");
    for (const name of Object.values(BODY_NAMES)) {
      expect(spec.components.schemas).toHaveProperty(name);
    }
    const mcp = await get("/mcp");
    expect(mcp.status).toBe(404);
    expect(await mcp.json()).toMatchObject({ code: "not-found" });
  });

  it("rate limits per client IP with 429 + Retry-After", async () => {
    const responses = await Promise.all(
      Array.from({ length: 80 }, () => get("/health", { "cf-connecting-ip": "192.0.2.1" })),
    );
    const limited = responses.find((res) => res.status === 429);
    expect(limited).toBeDefined();
    expect(limited?.headers.get("Retry-After")).toBe("60");
    expect(await limited?.json()).toMatchObject({ code: "rate-limited", status: 429 });
    expect((await get("/health")).status).toBe(200);
  });

  it("does not rate limit service-binding requests (already limited at ingress)", async () => {
    const responses = await Promise.all(Array.from({ length: 80 }, () => viaBinding("192.0.2.2")));
    expect(responses.every((res) => res.status === 200)).toBe(true);
  });

  it("ignores X-Arxivv-Client-Ip when cf-connecting-ip is present", async () => {
    const responses = await Promise.all(
      Array.from({ length: 80 }, (_, i) =>
        get("/health", {
          "cf-connecting-ip": `198.51.100.${i}`,
          "X-Arxivv-Client-Ip": "192.0.2.4",
        }),
      ),
    );
    expect(responses.every((res) => res.status === 200)).toBe(true);
  });
});

describe("landing page", () => {
  it("serves our root page on arxivv.org with the independence notice", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("not affiliated with, endorsed by, or operated by arXiv");
    expect(html).toContain("https://docs.arxivv.org");
    expect(html).toContain("Thank you to arXiv for use of its open access interoperability");
  });

  it("serves markdown to agents that ask for it", async () => {
    const res = await get("/", { Accept: "text/markdown" });
    expect(res.headers.get("Content-Type")).toContain("text/markdown");
    expect(await res.text()).toMatch(/^# arXivv/);
  });

  it("keeps proxying the root of alias hosts", async () => {
    const res = await exports.default.fetch("https://rss.arxivv.org/", {
      headers: { "cf-connecting-ip": "192.0.2.9" },
    });
    expect(res.headers.get("Content-Type")).not.toContain("text/html; charset=UTF-8");
    expect(await res.text()).not.toContain("not affiliated with");
  });

  it("keeps host-dependent responses out of the shared cache", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      new URL(input instanceof Request ? input.url : input).host === "rss.arxiv.org"
        ? new Response("feed", {
            headers: { "Cache-Control": "public, max-age=600, s-maxage=86400" },
          })
        : arxiv.handler(input, init),
    );
    const proxied = await exports.default.fetch("https://rss.arxivv.org/rss/cs.CL", {
      headers: { "cf-connecting-ip": "192.0.2.10" },
    });
    expect(proxied.headers.get("Cache-Control")).toBe("private, max-age=600");
    expect((await get("/abs/1706.03762")).headers.get("Cache-Control")).toBe("private");
    expect((await get("/")).headers.get("Cache-Control")).toBe("private, max-age=3600");
  });
});

describe("ArxivGate", () => {
  it("returns increasing delayMs under burst", async () => {
    const stub = env.ARXIV_GATE.getByName("test-burst");
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        stub.fetch("https://gate/acquire?bucket=build", { method: "POST" }),
      ),
    );
    const bodies = await Promise.all(responses.map((res) => res.json<{ delayMs: number }>()));
    const delays = bodies.map((body) => body.delayMs).toSorted((a, b) => a - b);
    expect(delays.slice(0, 4)).toEqual([0, 0, 0, 0]);
    for (let i = 5; i < delays.length; i++) {
      expect(delays[i]).toBeGreaterThan(delays[i - 1] ?? 0);
    }
  });
});

describe("harvest", () => {
  it("upserts today's records and purges papers that gained versions", async () => {
    const versions = fakeDb.versions.get("1706.03762") ?? [];
    fakeDb.versions.set(
      "1706.03762",
      versions.filter((v) => v.version <= 5),
    );
    const { purge, list } = await schedule(DAILY_CRON, Date.UTC(2026, 9, 14, 4));
    expect(list).toHaveLength(2);
    expect(list[0]?.url).toContain("from=2026-10-14&until=2026-10-14");
    expect(list[1]?.url).toContain("resumptionToken=page-2");
    expect(purge).toHaveBeenCalledWith({ tags: ["paper:1706.03762"] });
    expect(fakeDb.runs.at(-1)).toMatchObject({ fromDate: "2026-10-14", status: "ok", records: 2 });
  });

  it("backfills the newest days without a complete run, then stops", async () => {
    const now = Date.UTC(2026, 9, 22, 0, 10);
    expect(day(0)).toBe(COVERAGE_FROM);
    for (let n = 0; day(n) <= "2026-10-21"; n++) {
      if (day(n) === "2026-09-30") continue;
      fakeDb.runs.push({
        id: fakeDb.runs.length + 1,
        fromDate: day(n),
        untilDate: day(n),
        records: 1,
        status: day(n) === "2026-10-21" ? "failed" : "ok",
        startedAt: new Date(Date.parse(day(n)) + 86_400_000 + 4 * 3_600_000),
        finishedAt: null,
        error: null,
      });
    }

    const first = await schedule(BACKFILL_CRON, now);
    expect(first.list.filter((r) => r.url.includes("from="))).toMatchObject([
      { url: expect.stringContaining("from=2026-10-21") },
      { url: expect.stringContaining("from=2026-09-30") },
    ]);
    expect(fakeDb.runs.slice(-2)).toMatchObject([
      { fromDate: "2026-10-21", status: "ok" },
      { fromDate: "2026-09-30", status: "ok" },
    ]);
    const second = await schedule(BACKFILL_CRON, now);
    expect(second.list).toHaveLength(0);
  });
});

describe("/papers.json", () => {
  beforeAll(async () => {
    await Effect.runPromise(
      Effect.all([
        seedPaper("2609.00001", ["cs.CL"], [Date.UTC(2026, 8, 1, 9)]),
        seedPaper("2609.00002", ["cs.LG", "cs.CL"], [Date.UTC(2026, 8, 2, 9)]),
        seedPaper("2609.00003", ["math.AG"], [Date.UTC(2026, 8, 2, 9), Date.UTC(2026, 8, 20)]),
        seedPaper("2609.00004", ["cs.CL"], [Date.UTC(2026, 8, 3, 23, 59)]),
        seedPaper("2609.00005", ["cs.CL"], [Date.UTC(2026, 8, 4)]),
      ]),
    );
  });

  it("lists papers first submitted in the range, newest first, with abstracts", async () => {
    const res = await get("/papers.json?from=2026-09-01&to=2026-09-03");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=600");
    expect(res.headers.get("X-Arxivv-Schema")).toBe("1");
    const body: any = await res.json();
    expect(body).toMatchObject({
      schema: 1,
      from: "2026-09-01",
      to: "2026-09-03",
      coverage: { from: COVERAGE_FROM },
    });
    expect(body.next).toBeUndefined();
    expect(body.papers.map((p: any) => p.id)).toEqual([
      "2609.00004",
      "2609.00003",
      "2609.00002",
      "2609.00001",
    ]);
    expect(body.papers[1]).toEqual({
      id: "2609.00003",
      version: 2,
      submittedAt: "2026-09-02T09:00:00.000Z",
      updatedAt: "2026-09-20T00:00:00.000Z",
      title: "Paper 2609.00003",
      authors: "Ada Lovelace, Alan Turing",
      abstract: "Abstract of 2609.00003.",
      categories: ["math.AG"],
      primaryCategory: "math.AG",
      withdrawn: true,
    });
    expect(body.papers[0].withdrawn).toBe(false);
  });

  it("filters by category and pages with next", async () => {
    const first: any = await (
      await get("/papers.json?from=2026-09-01&to=2026-09-30&category=cs.CL&limit=2")
    ).json();
    expect(first.category).toBe("cs.CL");
    expect(first.papers.map((p: any) => p.id)).toEqual(["2609.00005", "2609.00004"]);
    expect(first.next).toMatch(
      /^\/papers\.json\?from=2026-09-01&to=2026-09-30&category=cs.CL&limit=2&cursor=/u,
    );
    const second: any = await (await get(first.next)).json();
    expect(second.papers.map((p: any) => p.id)).toEqual(["2609.00002", "2609.00001"]);
    expect(second.next).toBeUndefined();
  });

  it("rejects bad queries with 400 invalid-query", async () => {
    const queries = [
      "",
      "from=2026-09-01",
      "from=2026-09-31&to=2026-10-01",
      "from=2026-09-05&to=2026-09-01",
      "from=2026-09-01&to=2026-09-02&limit=0",
      "from=2026-09-01&to=2026-09-02&limit=101",
      "from=2026-09-01&to=2026-09-02&cursor=nope",
    ];
    const responses = await Promise.all(queries.map((query) => get(`/papers.json?${query}`)));
    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    }
    const bodies = await Promise.all(responses.map((res) => res.json()));
    for (const body of bodies) {
      expect(body).toMatchObject({ code: "invalid-query", title: "Invalid query" });
    }
  });
});
