import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Effect, Layer } from "effect";
import { DbError } from "./errors.ts";
import { Db } from "./service.ts";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export const layerTest = Layer.effect(
  Db,
  Effect.gen(function* () {
    const client = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => PGlite.create(),
        catch: (cause) => new DbError({ operation: "layerTest", cause }),
      }),
      (pglite) => Effect.ignore(Effect.tryPromise(() => pglite.close())),
    );
    const db = drizzle({ client });
    yield* Effect.tryPromise({
      try: () => migrate(db, { migrationsFolder }),
      catch: (cause) => new DbError({ operation: "migrate", cause }),
    });
    return Db.make((operation, f) =>
      Effect.tryPromise({
        try: () => f(db),
        catch: (cause) => new DbError({ operation, cause }),
      }),
    );
  }),
);
