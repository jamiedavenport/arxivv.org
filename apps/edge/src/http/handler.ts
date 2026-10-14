import { SCHEMA_VERSION, type Inferred } from "@arxivv/schema";
import { Effect } from "effect";
import {
  Builder,
  loadInferred,
  loadTree,
  peekTree,
  resolvePaper,
  storageFailure,
  type Resolved,
} from "../services/paper.ts";
import * as Render from "../services/render.ts";
import { Storage } from "../services/storage.ts";
import {
  arxivvHeaders,
  ASYNC_RETRY_AFTER,
  cacheControl,
  cacheTag,
  CONTENT_TYPES,
  NO_STORE,
  type HeaderInput,
} from "./headers.ts";
import { parsePreferences } from "./prefer.ts";
import { ApiError } from "./problems.ts";
import type { Resource, RouteMatch } from "./routes.ts";

export interface PaperRequest {
  readonly url: URL;
  readonly prefer: string | undefined;
  readonly annotate: (attributes: Record<string, unknown>) => void;
  readonly background: (effect: Effect.Effect<unknown, unknown, Builder>) => void;
}

const json = (value: unknown): [string, string] => [CONTENT_TYPES.json, JSON.stringify(value)];

const renderBody = (
  resource: Resource,
  input: Render.RenderInput,
  inferred: Inferred | undefined,
): [string, string] | undefined => {
  switch (resource.type) {
    case "paper":
      if (resource.format === "md") return [CONTENT_TYPES.md, Render.markdown(input)];
      if (resource.format === "txt") return [CONTENT_TYPES.txt, Render.text(input)];
      return inferred === undefined ? undefined : json(Render.paperJson(input, inferred));
    case "outline":
      return inferred === undefined ? undefined : json(Render.outline(input, inferred));
    case "metadata":
      return undefined;
    case "references":
      return json(Render.references(input));
    case "figures":
      return json(Render.figures(input));
    case "figure": {
      const figure = Render.figure(input, resource.anchor);
      return figure === undefined ? undefined : json(figure);
    }
    case "section": {
      const markdown = Render.section(input, resource.anchor);
      return markdown === undefined ? undefined : [CONTENT_TYPES.md, markdown];
    }
    case "asset":
      return undefined;
  }
  return undefined;
};

const notFound = (detail: string) => new ApiError({ code: "not-found", detail });

const asset = Effect.fn("Paper.asset")(function* (paper: Resolved, path: string) {
  const object = yield* (yield* Storage)
    .getAsset(paper.idv, path)
    .pipe(Effect.mapError(storageFailure));
  if (object === undefined) return yield* notFound(`Asset ${path} is not mirrored (yet)`);
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      ETag: object.httpEtag,
      "Cache-Control": cacheControl({
        versioned: paper.versioned,
        provisional: false,
        applied: false,
      }),
      ...(paper.versioned ? {} : { "Cache-Tag": cacheTag(paper.id) }),
      "X-Arxivv-Schema": String(SCHEMA_VERSION),
      "X-Arxivv-Version": String(paper.version),
    },
  });
});

type Base = Pick<HeaderInput, "id" | "version" | "versioned" | "canonicalPath">;

/** Metadata without building: never calls the `PaperBuilder` and ignores `Prefer`. */
const metadata = Effect.fn("Paper.metadata")(function* (
  req: PaperRequest,
  paper: Resolved,
  base: Base,
) {
  const tree = yield* peekTree(paper.idv);
  const inferred = tree === undefined ? undefined : yield* loadInferred(paper.idv, tree.builtAt);
  req.annotate({ "arxivv.cache": tree === undefined ? "unbuilt" : "hit" });
  const built = tree === undefined || inferred === undefined ? undefined : { tree, inferred };
  return Response.json(Render.metadataJson(paper, `https://${req.url.host}`, built), {
    headers: arxivvHeaders({
      ...base,
      tree,
      pending: inferred?.status === "pending",
      failed: inferred?.status === "failed",
      provisional: tree === undefined,
    }),
  });
});

/** Our formats (§6, §7): resolve → tree → inferred → render → headers. */
export const handlePaper = Effect.fn("Paper.handle")(function* (
  req: PaperRequest,
  match: RouteMatch,
) {
  const { def, resource } = match;
  const prefs = parsePreferences(req.prefer, req.url.searchParams);
  const paper = yield* resolvePaper(match.ref);
  req.annotate({
    "arxiv.id": paper.id,
    "arxiv.version": paper.version,
    "arxivv.format": resource.type === "paper" ? resource.format : resource.type,
  });
  if (resource.type === "asset") return yield* asset(paper, resource.path);

  const base: Base = {
    id: paper.id,
    version: paper.version,
    versioned: paper.versioned,
    canonicalPath: `/${paper.idv}${match.rest}`,
  };
  if (resource.type === "metadata") return yield* metadata(req, paper, base);

  if (prefs.async && (yield* peekTree(paper.idv)) === undefined) {
    req.annotate({ "arxivv.cache": "async" });
    req.background(Builder.use((builder) => builder.build(paper.idv)));
    return Response.json(
      { status: "building", location: req.url.href },
      {
        status: 202,
        headers: {
          ...arxivvHeaders({ ...base, applied: ["respond-async"] }),
          Location: req.url.href,
          "Retry-After": ASYNC_RETRY_AFTER,
        },
      },
    );
  }

  const { tree, cache } = yield* loadTree(paper.idv);
  req.annotate({
    "arxivv.cache": cache,
    "arxivv.quality": tree.quality.score,
    "arxivv.source": tree.source,
  });

  const inferred = def.inferred
    ? yield* loadInferred(paper.idv, tree.builtAt, def.wait ? prefs.wait : undefined)
    : undefined;
  const applied = def.wait && prefs.wait !== undefined ? [`wait=${prefs.wait}`] : [];
  const input = { paper, tree, origin: `https://${req.url.host}` };

  const body = renderBody(resource, input, inferred);
  if (body === undefined) {
    const anchor = "anchor" in resource ? resource.anchor : def.path;
    return yield* notFound(`No ${resource.type} ${anchor} in ${paper.idv}`);
  }
  const [contentType, content] = body;
  return new Response(content, {
    headers: {
      "Content-Type": contentType,
      ...arxivvHeaders({
        ...base,
        tree,
        pending: inferred?.status === "pending",
        failed: inferred?.status === "failed",
        applied,
      }),
    },
  });
});

export const errorHeaders = {
  "X-Arxivv-Schema": String(SCHEMA_VERSION),
  Vary: "Prefer",
  "Cache-Control": NO_STORE,
};
