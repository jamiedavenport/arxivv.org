import { splitIdv, type Idv, type PaperId } from "@arxivv/schema";
import { Clock, Config, Context, Effect, Layer, Schedule } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientError,
  type HttpClientResponse,
} from "effect/http";
import { ArxivHttpError, ArxivNoHtml, ArxivParseError, ArxivRateLimited } from "./errors.ts";
import { ArxivGate } from "./gate.ts";
import { arxivUrls, htmlAssetUrl } from "./hosts.ts";
import { parseOaiResponse, type ArxivRecord, type OaiPage } from "./oai.ts";

export const OAI_ENDPOINT = "https://oaipmh.arxiv.org/oai";

export interface ArxivAsset {
  readonly body: Uint8Array;
  readonly contentType: string;
}

export interface OaiListRecordsOptions {
  readonly from: string;
  readonly until?: string;
  readonly set?: string;
  readonly resumptionToken?: string;
}

export type ArxivRequestError = ArxivHttpError | ArxivRateLimited;

const ACCEPT_HTML = "text/html,application/xhtml+xml";
const ACCEPT_XML = "text/xml,application/xml";

const isLatexmlDocument = (html: string): boolean => html.includes("ltx_document");

const parseRetryAfter = (value: string | undefined, now: number): number | undefined => {
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
};

const annotateIdv = (idv: Idv) => {
  const { id, version } = splitIdv(idv);
  return Effect.annotateCurrentSpan({ "arxiv.id": id, "arxiv.version": version });
};

const oaiRecordUrl = (id: string) => {
  const url = new URL(OAI_ENDPOINT);
  url.searchParams.set("verb", "GetRecord");
  url.searchParams.set("identifier", `oai:arXiv.org:${id}`);
  url.searchParams.set("metadataPrefix", "arXivRaw");
  return url.toString();
};

const oaiListUrl = (options: OaiListRecordsOptions) => {
  const url = new URL(OAI_ENDPOINT);
  url.searchParams.set("verb", "ListRecords");
  if (options.resumptionToken !== undefined) {
    url.searchParams.set("resumptionToken", options.resumptionToken);
    return url.toString();
  }
  url.searchParams.set("metadataPrefix", "arXivRaw");
  url.searchParams.set("from", options.from);
  if (options.until !== undefined) url.searchParams.set("until", options.until);
  if (options.set !== undefined) url.searchParams.set("set", options.set);
  return url.toString();
};

export const ArxivClientConfig = Config.all({
  version: Config.String("ARXIVV_VERSION").pipe(Config.withDefault("0.1.0")),
  contact: Config.String("ARXIV_CONTACT").pipe(Config.withDefault("x@jxd.dev")),
});

export const userAgent = ({ version, contact }: { version: string; contact: string }): string =>
  `arxivv/${version} (+https://arxivv.org; mailto:${contact})`;

export class Arxiv extends Context.Service<
  Arxiv,
  {
    fetchHtml(idv: Idv): Effect.Effect<string, ArxivRequestError | ArxivNoHtml>;
    fetchAsset(idv: Idv, path: string): Effect.Effect<ArxivAsset, ArxivRequestError>;
    oaiGetRecord(id: PaperId): Effect.Effect<ArxivRecord, ArxivRequestError | ArxivParseError>;
    oaiListRecords(
      options: OaiListRecordsOptions,
    ): Effect.Effect<OaiPage, ArxivRequestError | ArxivParseError>;
  }
>()("@arxivv/arxiv/Arxiv") {
  static readonly layer = Layer.effect(
    Arxiv,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const gate = yield* ArxivGate;
      const ua = userAgent(yield* ArxivClientConfig);

      const send = <A>(
        url: string,
        accept: string,
        read: (
          res: HttpClientResponse.HttpClientResponse,
        ) => Effect.Effect<A, HttpClientError.HttpClientError>,
      ): Effect.Effect<A, ArxivRequestError> =>
        Effect.gen(function* () {
          yield* gate.acquire;
          const res = yield* client.execute(
            HttpClientRequest.get(url).pipe(
              HttpClientRequest.setHeaders({ "user-agent": ua, accept }),
            ),
          );
          yield* Effect.annotateCurrentSpan("http.status", res.status);
          if (res.status >= 200 && res.status < 300) return yield* read(res);
          const retryAfter = res.headers["retry-after"];
          if (res.status === 429 || (res.status === 503 && retryAfter !== undefined)) {
            const retryAfterSeconds = parseRetryAfter(retryAfter, yield* Clock.currentTimeMillis);
            return yield* new ArxivRateLimited(
              retryAfterSeconds === undefined ? { url } : { url, retryAfterSeconds },
            );
          }
          return yield* new ArxivHttpError({ url, status: res.status });
        }).pipe(
          Effect.retry({
            while: (e) =>
              e._tag === "HttpClientError" || (e._tag === "ArxivHttpError" && e.status >= 500),
            schedule: Schedule.exponential("250 millis").pipe(Schedule.jittered),
            times: 3,
          }),
          Effect.catchTag("HttpClientError", (e) =>
            Effect.fail(
              new ArxivHttpError({ url, status: e.response?.status ?? 0, detail: e.message }),
            ),
          ),
        );

      const oai = Effect.fnUntraced(function* (url: string) {
        const xml = yield* send(url, ACCEPT_XML, (res) => res.text);
        const parsed = yield* Effect.try({
          try: () => parseOaiResponse(xml),
          catch: (cause) => new ArxivParseError({ what: "oai", cause }),
        });
        if (parsed._tag === "Error") {
          const status = parsed.error.code === "idDoesNotExist" ? 404 : 400;
          return yield* new ArxivHttpError({
            url,
            status,
            detail: `${parsed.error.code}: ${parsed.error.message}`,
          });
        }
        return parsed;
      });

      const fetchHtml = Effect.fn("Arxiv.fetchHtml")(function* (idv: Idv) {
        yield* annotateIdv(idv);
        const html = yield* send(arxivUrls(idv).html, ACCEPT_HTML, (res) => res.text).pipe(
          Effect.catchTag("ArxivHttpError", (e) =>
            Effect.fail(e.status === 404 ? new ArxivNoHtml({ idv }) : e),
          ),
        );
        if (!isLatexmlDocument(html)) return yield* new ArxivNoHtml({ idv });
        return html;
      });

      const fetchAsset = Effect.fn("Arxiv.fetchAsset")(function* (idv: Idv, path: string) {
        yield* annotateIdv(idv);
        return yield* send(htmlAssetUrl(idv, path), "*/*", (res) =>
          Effect.map(res.arrayBuffer, (buffer) => ({
            body: new Uint8Array(buffer),
            contentType: res.headers["content-type"] ?? "application/octet-stream",
          })),
        );
      });

      const oaiGetRecord = Effect.fn("Arxiv.oaiGetRecord")(function* (id: PaperId) {
        yield* Effect.annotateCurrentSpan("arxiv.id", id);
        const page = yield* oai(oaiRecordUrl(id));
        const record = page.records[0];
        if (record === undefined) {
          return yield* new ArxivParseError({
            what: "oai",
            cause: new Error(`GetRecord for ${id} returned no record`),
          });
        }
        return record;
      });

      const oaiListRecords = Effect.fn("Arxiv.oaiListRecords")(function* (
        options: OaiListRecordsOptions,
      ) {
        yield* Effect.annotateCurrentSpan({
          "oai.from": options.from,
          "oai.set": options.set ?? "",
        });
        const { _tag, ...page } = yield* oai(oaiListUrl(options));
        yield* Effect.annotateCurrentSpan("oai.records", page.records.length);
        return page;
      });

      return Arxiv.of({ fetchHtml, fetchAsset, oaiGetRecord, oaiListRecords });
    }),
  );

  static readonly layerTest = (handler: (request: Request) => Response | Promise<Response>) =>
    Arxiv.layer.pipe(
      Layer.provide(ArxivGate.layerNoop),
      Layer.provide(
        FetchHttpClient.layer.pipe(
          Layer.provide(
            Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
              Promise.resolve(handler(new Request(input, init))),
            ),
          ),
        ),
      ),
    );
}
