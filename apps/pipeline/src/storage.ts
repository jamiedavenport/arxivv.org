import { splitIdv, type Idv } from "@arxivv/schema";
import { Context, Effect, Layer, Schema } from "effect";

/** R2 keys under `papers/{id}/v{n}/` (architecture §4). */
export const paperKeys = (idv: Idv) => {
  const { id, version } = splitIdv(idv);
  const root = `papers/${id}/v${version}`;
  return {
    tree: `${root}/tree.json`,
    inferred: `${root}/inferred.json`,
    html: `${root}/raw/html/index.html`,
    asset: (path: string) => `${root}/raw/html/assets/${path.replace(/^\/+/u, "")}`,
  };
};

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  operation: Schema.String,
  key: Schema.String,
  cause: Schema.Defect(),
}) {}

const attempt = <A>(operation: string, key: string, f: () => Promise<A>) =>
  Effect.tryPromise({ try: f, catch: (cause) => new StorageError({ operation, key, cause }) });

export class Papers extends Context.Service<
  Papers,
  {
    getText(key: string): Effect.Effect<string | undefined, StorageError>;
    exists(key: string): Effect.Effect<boolean, StorageError>;
    put(
      key: string,
      body: string | Uint8Array,
      contentType: string,
    ): Effect.Effect<void, StorageError>;
    putJson(key: string, value: unknown): Effect.Effect<void, StorageError>;
  }
>()("arxivv-pipeline/Papers") {
  static readonly make = (bucket: R2Bucket): Papers["Service"] => {
    const getText = (key: string) =>
      attempt("get", key, async () => (await bucket.get(key))?.text());
    const put = (key: string, body: string | Uint8Array, contentType: string) =>
      Effect.asVoid(
        attempt("put", key, () => bucket.put(key, body, { httpMetadata: { contentType } })),
      );
    return Papers.of({
      getText,
      exists: (key) =>
        Effect.map(
          attempt("head", key, () => bucket.head(key)),
          (o) => o !== null,
        ),
      put,
      putJson: (key, value) => put(key, JSON.stringify(value), "application/json"),
    });
  };

  static readonly layer = (bucket: R2Bucket) => Layer.succeed(Papers, Papers.make(bucket));
}
