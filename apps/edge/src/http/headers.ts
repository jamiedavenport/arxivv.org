import { SCHEMA_VERSION, type PaperId, type StoredTree } from "@arxivv/schema";

export const CONTENT_TYPES = {
  md: "text/markdown; charset=utf-8",
  json: "application/json",
  txt: "text/plain; charset=utf-8",
} as const;

export const IMMUTABLE = "public, max-age=31536000, immutable";
export const NO_STORE = "no-store";
export const INFERRED_RETRY_AFTER = "10";
export const ASYNC_RETRY_AFTER = "5";

export interface CacheInput {
  readonly versioned: boolean;
  /** Inferred fields are pending or failed and may still change. */
  readonly provisional: boolean;
  readonly applied: boolean;
}

/** Decision 43. */
export const cacheControl = ({ versioned, provisional, applied }: CacheInput): string => {
  if (applied) return NO_STORE;
  if (provisional) return "public, max-age=30";
  return versioned ? IMMUTABLE : "public, max-age=3600, stale-while-revalidate=86400";
};

export const cacheTag = (id: PaperId) => `paper:${id}`;

export interface HeaderInput {
  readonly id: PaperId;
  readonly version: number;
  readonly versioned: boolean;
  readonly canonicalPath: string;
  readonly tree?: StoredTree | undefined;
  readonly pending?: boolean;
  readonly failed?: boolean;
  /** Not yet final for another reason (e.g. `metadata.json` before the tree is built). */
  readonly provisional?: boolean;
  readonly applied?: ReadonlyArray<string>;
}

/** Headers on every arXivv paper response (§6, decisions 28, 43). */
export const arxivvHeaders = (input: HeaderInput): Record<string, string> => {
  const applied = input.applied ?? [];
  const pending = input.pending ?? false;
  return {
    "X-Arxivv-Schema": String(SCHEMA_VERSION),
    "X-Arxivv-Version": String(input.version),
    ...(input.tree === undefined
      ? {}
      : {
          "X-Arxivv-Quality": String(input.tree.quality.score),
          "X-Arxivv-Source": input.tree.source,
        }),
    Vary: "Prefer",
    "Cache-Control": cacheControl({
      versioned: input.versioned,
      provisional: pending || (input.failed ?? false) || (input.provisional ?? false),
      applied: applied.length > 0,
    }),
    ...(input.versioned
      ? {}
      : { Link: `<${input.canonicalPath}>; rel="canonical"`, "Cache-Tag": cacheTag(input.id) }),
    ...(applied.length > 0 ? { "Preference-Applied": applied.join(", ") } : {}),
    ...(pending ? { "Retry-After": INFERRED_RETRY_AFTER } : {}),
  };
};
