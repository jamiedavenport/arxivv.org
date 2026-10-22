import {
  FiguresJson,
  Outline,
  PaperJson,
  PapersJson,
  Problem,
  ReferencesJson,
  type PaperRef,
} from "@arxivv/schema";
import { Context, Effect, Layer, Schema } from "effect";

const ORIGIN = "https://arxivv.org";
export const CLIENT_IP_HEADER = "X-Arxivv-Client-Ip";

/** The MCP caller's IP, forwarded so the edge rate-limits per client (decision 25). */
export const ClientIp = Context.Reference<string | undefined>("arxivv-mcp/ClientIp", {
  defaultValue: () => undefined,
});

export class EdgeError extends Schema.TaggedError<EdgeError>()("EdgeError", {
  code: Schema.String,
  status: Schema.Int,
  detail: Schema.String,
}) {}

export interface WaitOptions {
  readonly wait?: number | undefined;
}

export interface Section {
  readonly idv: string;
  readonly markdown: string;
}

export type PapersQuery = {
  readonly from: string;
  readonly to: string;
  readonly category?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
};

export const refPath = (ref: PaperRef): string =>
  ref.version === undefined ? ref.id : `${ref.id}v${ref.version}`;

const query = (options: WaitOptions | undefined): string =>
  options?.wait === undefined ? "" : `?wait=${options.wait}`;

export class Edge extends Context.Service<
  Edge,
  {
    readonly paper: (ref: PaperRef, options?: WaitOptions) => Effect.Effect<PaperJson, EdgeError>;
    readonly outline: (ref: PaperRef, options?: WaitOptions) => Effect.Effect<Outline, EdgeError>;
    readonly references: (ref: PaperRef) => Effect.Effect<ReferencesJson, EdgeError>;
    readonly figures: (ref: PaperRef) => Effect.Effect<FiguresJson, EdgeError>;
    readonly section: (ref: PaperRef, anchor: string) => Effect.Effect<Section, EdgeError>;
    readonly papers: (query: PapersQuery) => Effect.Effect<PapersJson, EdgeError>;
  }
>()("arxivv-mcp/Edge") {
  static readonly layer = (binding: Fetcher): Layer.Layer<Edge> => {
    const request = Effect.fnUntraced(function* (path: string) {
      const ip = yield* ClientIp;
      const response = yield* Effect.tryPromise({
        try: () =>
          binding.fetch(
            `${ORIGIN}${path}`,
            ip === undefined ? undefined : { headers: { [CLIENT_IP_HEADER]: ip } },
          ),
        catch: (cause) =>
          new EdgeError({
            code: "upstream",
            status: 502,
            detail: `Edge unreachable: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      });
      return response.ok ? response : yield* failure(response);
    });

    const json = <A>(schema: Schema.Decoder<A>, path: string) =>
      request(path).pipe(
        Effect.flatMap((response) =>
          Effect.tryPromise({
            try: (): Promise<unknown> => response.json(),
            catch: () => invalid(path, "body is not JSON"),
          }),
        ),
        Effect.flatMap((body) =>
          Schema.decodeUnknownEffect(schema)(body).pipe(
            Effect.mapError((error) => invalid(path, error.message)),
          ),
        ),
      );

    return Layer.succeed(Edge)({
      paper: (ref, options) => json(PaperJson, `/${refPath(ref)}.json${query(options)}`),
      outline: (ref, options) => json(Outline, `/${refPath(ref)}/outline.json${query(options)}`),
      references: (ref) => json(ReferencesJson, `/${refPath(ref)}/references.json`),
      figures: (ref) => json(FiguresJson, `/${refPath(ref)}/figures.json`),
      papers: ({ from, to, category, limit, cursor }) => {
        const params = new URLSearchParams({
          from,
          to,
          ...(category === undefined ? {} : { category }),
          ...(limit === undefined ? {} : { limit: String(limit) }),
          ...(cursor === undefined ? {} : { cursor }),
        });
        return json(PapersJson, `/papers.json?${params.toString()}`);
      },
      section: (ref, anchor) =>
        request(`/${refPath(ref)}/sections/${encodeURIComponent(anchor)}.md`).pipe(
          Effect.flatMap((response) =>
            Effect.tryPromise({
              try: () => response.text(),
              catch: () => invalid(anchor, "unreadable body"),
            }).pipe(
              Effect.map((markdown) => {
                const version = response.headers.get("X-Arxivv-Version") ?? ref.version;
                return { idv: version === undefined ? ref.id : `${ref.id}v${version}`, markdown };
              }),
            ),
          ),
        ),
    });
  };
}

const failure = (response: Response) =>
  Effect.tryPromise(() => response.text()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Problem))),
    Effect.map(
      (problem) =>
        new EdgeError({
          code: problem.code,
          status: problem.status,
          detail: problem.detail ?? problem.title,
        }),
    ),
    Effect.orElseSucceed(
      () =>
        new EdgeError({
          code: "upstream",
          status: response.status,
          detail: `arXivv edge responded ${response.status} ${response.statusText}`.trim(),
        }),
    ),
    Effect.flatMap(Effect.fail),
  );

const invalid = (path: string, reason: string) =>
  new EdgeError({ code: "invalid-response", status: 502, detail: `${path}: ${reason}` });
