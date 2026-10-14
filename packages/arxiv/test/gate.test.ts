import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { ArxivGate } from "../src/gate.ts";

describe("ArxivGate.layerLocal", () => {
  it.effect("allows a burst, then spaces requests at the configured rate", () =>
    Effect.gen(function* () {
      const gate = yield* ArxivGate;
      const times: number[] = [];
      const fiber = yield* Effect.forkChild(
        Effect.forEach(
          [1, 2, 3, 4, 5],
          () =>
            gate.acquire.pipe(
              Effect.andThen(Clock.currentTimeMillis),
              Effect.map((t) => times.push(t)),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      );
      yield* TestClock.adjust(10_000);
      yield* Fiber.join(fiber);
      assert.deepStrictEqual(times, [0, 0, 1000, 2000, 3000]);
    }).pipe(Effect.provide(ArxivGate.layerLocal({ rps: 1, burst: 2 }))),
  );

  it.effect("refills tokens over time", () =>
    Effect.gen(function* () {
      const gate = yield* ArxivGate;
      yield* gate.acquire;
      yield* gate.acquire;
      yield* TestClock.adjust(2_000);
      const start = yield* Clock.currentTimeMillis;
      yield* gate.acquire;
      yield* gate.acquire;
      assert.strictEqual(yield* Clock.currentTimeMillis, start);
    }).pipe(Effect.provide(ArxivGate.layerLocal({ rps: 1, burst: 2 }))),
  );
});

describe("ArxivGate.layerNoop", () => {
  it.effect("never waits", () =>
    Effect.gen(function* () {
      const gate = yield* ArxivGate;
      yield* Effect.forEach([1, 2, 3], () => gate.acquire, { discard: true });
    }).pipe(Effect.provide(ArxivGate.layerNoop)),
  );
});
