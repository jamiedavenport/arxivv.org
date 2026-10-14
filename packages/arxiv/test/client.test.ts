import { assert, describe, it } from "@effect/vitest";
import { Idv, PaperId } from "@arxivv/schema";
import { Effect } from "effect";
import { Arxiv } from "../src/client.ts";
import { idDoesNotExist, latexmlPage, listWithToken, noDocumentPage } from "./samples.ts";

const idv = Idv.make("1706.03762v7");

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });

const xml = (body: string) => new Response(body, { headers: { "content-type": "text/xml" } });

const run = <A, E>(
  handler: (request: Request) => Response | Promise<Response>,
  f: (arxiv: Arxiv["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* f(yield* Arxiv);
  }).pipe(Effect.provide(Arxiv.layerTest(handler)));

describe("Arxiv.fetchHtml", () => {
  it.effect("returns LaTeXML HTML with identifying headers", () =>
    Effect.gen(function* () {
      const seen: Request[] = [];
      const body = yield* run(
        (request) => {
          seen.push(request);
          return html(latexmlPage);
        },
        (arxiv) => arxiv.fetchHtml(idv),
      );
      assert.strictEqual(body, latexmlPage);
      assert.strictEqual(seen[0]?.url, "https://arxiv.org/html/1706.03762v7");
      assert.strictEqual(
        seen[0]?.headers.get("user-agent"),
        "arxivv/0.1.0 (+https://arxivv.org; mailto:x@jxd.dev)",
      );
      assert.match(seen[0]?.headers.get("accept") ?? "", /text\/html/u);
    }),
  );

  it.effect("maps 404 to ArxivNoHtml", () =>
    Effect.gen(function* () {
      const error = yield* run(
        () => html(noDocumentPage, 404),
        (arxiv) => Effect.flip(arxiv.fetchHtml(idv)),
      );
      assert.strictEqual(error._tag, "ArxivNoHtml");
    }),
  );

  it.effect("maps a 200 page without a LaTeXML document to ArxivNoHtml", () =>
    Effect.gen(function* () {
      const error = yield* run(
        () => html(noDocumentPage),
        (arxiv) => Effect.flip(arxiv.fetchHtml(idv)),
      );
      assert.strictEqual(error._tag, "ArxivNoHtml");
    }),
  );

  it.effect("maps 503 with Retry-After to ArxivRateLimited without retrying", () =>
    Effect.gen(function* () {
      let calls = 0;
      const error = yield* run(
        () => {
          calls++;
          return html("busy", 503, { "retry-after": "120" });
        },
        (arxiv) => Effect.flip(arxiv.fetchHtml(idv)),
      );
      assert.deepStrictEqual(
        {
          tag: error._tag,
          retryAfter: error._tag === "ArxivRateLimited" ? error.retryAfterSeconds : -1,
        },
        { tag: "ArxivRateLimited", retryAfter: 120 },
      );
      assert.strictEqual(calls, 1);
    }),
  );

  it.effect("maps 429 to ArxivRateLimited", () =>
    Effect.gen(function* () {
      const error = yield* run(
        () => html("slow down", 429),
        (arxiv) => Effect.flip(arxiv.fetchHtml(idv)),
      );
      assert.strictEqual(error._tag, "ArxivRateLimited");
    }),
  );

  it.live("retries transient 5xx responses", () =>
    Effect.gen(function* () {
      let calls = 0;
      const body = yield* run(
        () => (++calls < 3 ? html("oops", 502) : html(latexmlPage)),
        (arxiv) => arxiv.fetchHtml(idv),
      );
      assert.strictEqual(body, latexmlPage);
      assert.strictEqual(calls, 3);
    }),
  );
});

describe("Arxiv.fetchAsset", () => {
  it.effect("returns bytes and content type", () =>
    Effect.gen(function* () {
      const asset = yield* run(
        (request) => {
          assert.strictEqual(request.url, "https://arxiv.org/html/hep-th/9901001v1/x1.png");
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/png" },
          });
        },
        (arxiv) => arxiv.fetchAsset(Idv.make("hep-th/9901001v1"), "x1.png"),
      );
      assert.deepStrictEqual(asset, { body: new Uint8Array([1, 2, 3]), contentType: "image/png" });
    }),
  );
});

describe("Arxiv OAI", () => {
  it.effect("oaiGetRecord maps idDoesNotExist to a 404", () =>
    Effect.gen(function* () {
      const error = yield* run(
        (request) => {
          const url = new URL(request.url);
          assert.strictEqual(url.origin + url.pathname, "https://oaipmh.arxiv.org/oai");
          assert.strictEqual(url.searchParams.get("identifier"), "oai:arXiv.org:1706.99999");
          assert.strictEqual(url.searchParams.get("metadataPrefix"), "arXivRaw");
          return xml(idDoesNotExist);
        },
        (arxiv) => Effect.flip(arxiv.oaiGetRecord(PaperId.make("1706.99999"))),
      );
      assert.strictEqual(error._tag, "ArxivHttpError");
      assert.strictEqual(error._tag === "ArxivHttpError" ? error.status : 0, 404);
    }),
  );

  it.effect("oaiListRecords sends only the resumption token when continuing", () =>
    Effect.gen(function* () {
      const urls: URL[] = [];
      const page = yield* run(
        (request) => {
          urls.push(new URL(request.url));
          return xml(listWithToken);
        },
        (arxiv) => arxiv.oaiListRecords({ from: "2026-10-13", resumptionToken: "token|1000" }),
      );
      assert.deepStrictEqual(Object.fromEntries(urls[0]?.searchParams ?? []), {
        verb: "ListRecords",
        resumptionToken: "token|1000",
      });
      assert.strictEqual(page.records.length, 2);
      assert.strictEqual(page.resumptionToken, "token|1001");
      assert.strictEqual(page.completeListSize, 2500);
    }),
  );

  it.effect("oaiListRecords sends from/until/set on the first page", () =>
    Effect.gen(function* () {
      const urls: URL[] = [];
      yield* run(
        (request) => {
          urls.push(new URL(request.url));
          return xml(listWithToken);
        },
        (arxiv) => arxiv.oaiListRecords({ from: "2026-10-13", until: "2026-10-13", set: "cs" }),
      );
      assert.deepStrictEqual(Object.fromEntries(urls[0]?.searchParams ?? []), {
        verb: "ListRecords",
        metadataPrefix: "arXivRaw",
        from: "2026-10-13",
        until: "2026-10-13",
        set: "cs",
      });
    }),
  );
});
