import { ArxivGate, upstreamHost } from "@arxivv/arxiv";
import { Effect } from "effect";
import { ApiError } from "./problems.ts";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);

const forwardHeaders = (source: Headers, extra: Record<string, string>): Headers => {
  const dropped = new Set(
    (source.get("connection") ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length > 0),
  );
  const headers = new Headers();
  for (const [name, value] of source) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || dropped.has(key) || key.startsWith("cf-")) continue;
    headers.set(name, value);
  }
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return headers;
};

/** Forward a request to `origin` unchanged apart from hop-by-hop headers and `Host`. */
export const forward = (request: Request, origin: string, extra: Record<string, string> = {}) => {
  const url = new URL(request.url);
  const target = new URL(`${url.pathname}${url.search}`, origin);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return Effect.tryPromise({
    try: () =>
      fetch(target, {
        method: request.method,
        headers: forwardHeaders(request.headers, extra),
        redirect: "manual",
        ...(hasBody ? { body: request.body } : {}),
      }),
    catch: (cause) =>
      new ApiError({ code: "upstream", detail: `${target.host} unreachable: ${String(cause)}` }),
  });
};

/** Drop-in route (§7): the matching arXiv host, through the `proxy` gate bucket. */
export const proxyToArxiv = Effect.fn("proxy")(function* (request: Request, userAgent: string) {
  const host = upstreamHost(new URL(request.url).hostname);
  if (host === undefined) {
    return yield* new ApiError({ code: "not-found", detail: "No arXiv host for this hostname" });
  }
  yield* Effect.annotateCurrentSpan("upstream.host", host);
  yield* (yield* ArxivGate).acquire;
  return yield* forward(request, `https://${host}`, { "User-Agent": userAgent });
});
