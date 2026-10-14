import { Inferred, StoredTree, splitIdv, type Idv } from "@arxivv/schema";
import { Context, Effect, Layer, Schema } from "effect";

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  operation: Schema.String,
  key: Schema.String,
  cause: Schema.Defect(),
}) {}

const prefix = (idv: Idv) => {
  const { id, version } = splitIdv(idv);
  return `papers/${id}/v${version}`;
};

export const keys = {
  html: (idv: Idv) => `${prefix(idv)}/raw/html/index.html`,
  asset: (idv: Idv, path: string) => `${prefix(idv)}/raw/html/assets/${path.replace(/^\/+/u, "")}`,
  oai: (idv: Idv) => `${prefix(idv)}/raw/oai.json`,
  tree: (idv: Idv) => `${prefix(idv)}/tree.json`,
  inferred: (idv: Idv) => `${prefix(idv)}/inferred.json`,
};

const attempt = <A>(operation: string, key: string, f: () => Promise<A>) =>
  Effect.tryPromise({ try: f, catch: (cause) => new StorageError({ operation, key, cause }) });

const decodeTree = Schema.decodeUnknownEffect(StoredTree);
const decodeInferred = Schema.decodeUnknownEffect(Inferred);
const JSON_TYPE = { contentType: "application/json" };

export class Storage extends Context.Service<
  Storage,
  {
    getTree(idv: Idv): Effect.Effect<StoredTree | undefined, StorageError>;
    putTree(tree: StoredTree): Effect.Effect<void, StorageError>;
    getInferred(idv: Idv): Effect.Effect<Inferred | undefined, StorageError>;
    putInferred(idv: Idv, inferred: Inferred): Effect.Effect<void, StorageError>;
    putHtml(idv: Idv, html: string): Effect.Effect<void, StorageError>;
    /** The parsed arXivRaw record (the raw XML is not kept by the client), as `raw/oai.json`. */
    putOaiRecord(idv: Idv, record: unknown): Effect.Effect<void, StorageError>;
    getAsset(idv: Idv, path: string): Effect.Effect<R2ObjectBody | undefined, StorageError>;
  }
>()("arxivv-edge/Storage") {
  static readonly layer = (bucket: R2Bucket) => {
    const getJson = <A>(
      operation: string,
      key: string,
      decode: (u: unknown) => Effect.Effect<A, Schema.SchemaError>,
    ) =>
      attempt(operation, key, async () => {
        const object = await bucket.get(key);
        return object === null ? undefined : await object.json<unknown>();
      }).pipe(
        Effect.flatMap((body) =>
          body === undefined
            ? Effect.succeed(undefined)
            : decode(body).pipe(
                Effect.mapError((cause) => new StorageError({ operation, key, cause })),
              ),
        ),
      );

    const putJson = (operation: string, key: string, value: unknown) =>
      attempt(operation, key, () =>
        bucket.put(key, JSON.stringify(value), { httpMetadata: JSON_TYPE }),
      ).pipe(Effect.asVoid);

    return Layer.succeed(
      Storage,
      Storage.of({
        getTree: (idv) => getJson("getTree", keys.tree(idv), decodeTree),
        putTree: (tree) => putJson("putTree", keys.tree(tree.idv), tree),
        getInferred: (idv) => getJson("getInferred", keys.inferred(idv), decodeInferred),
        putInferred: (idv, inferred) => putJson("putInferred", keys.inferred(idv), inferred),
        putHtml: (idv, html) =>
          attempt("putHtml", keys.html(idv), () =>
            bucket.put(keys.html(idv), html, {
              httpMetadata: { contentType: "text/html; charset=utf-8" },
            }),
          ).pipe(Effect.asVoid),
        putOaiRecord: (idv, record) => putJson("putOaiRecord", keys.oai(idv), record),
        getAsset: (idv, path) =>
          attempt("getAsset", keys.asset(idv, path), async () => {
            const object = await bucket.get(keys.asset(idv, path));
            return object ?? undefined;
          }),
      }),
    );
  };
}
