import type { Idv } from "@arxivv/schema";
import { Effect, Schema } from "effect";
import { InvalidObject, MissingObject } from "../errors.ts";
import { Papers } from "../storage.ts";

export interface JobContext {
  readonly idv: Idv;
  readonly attempts: number;
}

/** Read and decode a JSON object from R2; `undefined` when absent. */
export const readJson = Effect.fnUntraced(function* <A>(key: string, schema: Schema.Decoder<A>) {
  const text = yield* (yield* Papers).getText(key);
  if (text === undefined) return undefined;
  return yield* Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (cause) => new InvalidObject({ key, detail: String(cause) }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError((error) =>
      error instanceof InvalidObject ? error : new InvalidObject({ key, detail: error.message }),
    ),
  );
});

/** Like `readJson`, but a missing object is a `MissingObject` failure. */
export const requireJson = Effect.fnUntraced(function* <A>(key: string, schema: Schema.Decoder<A>) {
  const value = yield* readJson(key, schema);
  return value === undefined ? yield* new MissingObject({ key }) : value;
});
