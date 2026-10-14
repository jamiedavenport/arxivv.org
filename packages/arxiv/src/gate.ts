import { Clock, Context, Effect, Layer, Semaphore } from "effect";

export interface ArxivGateOptions {
  readonly rps: number;
  readonly burst: number;
}

export type GateBucket = "build" | "proxy";

export interface TokenBucketState {
  readonly tokens: number;
  readonly last: number;
}

/** Pure token bucket step shared by the in-process gate and the Durable Object. */
export const tokenBucketAcquire = (
  state: TokenBucketState,
  now: number,
  { rps, burst }: ArxivGateOptions,
): { readonly state: TokenBucketState; readonly delayMs: number } => {
  const interval = 1000 / rps;
  const tokens = Math.min(burst, state.tokens + (now - state.last) / interval);
  if (tokens >= 1) return { state: { tokens: tokens - 1, last: now }, delayMs: 0 };
  const delayMs = Math.ceil((1 - tokens) * interval);
  return { state: { tokens: 0, last: now + delayMs }, delayMs };
};

/** HTTP protocol between `ArxivGate.layerDurableObject` and the `ArxivGate` Durable Object. */
export const GATE_ACQUIRE_PATH = "/acquire";
export interface GateAcquireResponse {
  readonly delayMs: number;
}

const isGateAcquireResponse = (u: unknown): u is GateAcquireResponse =>
  typeof u === "object" && u !== null && typeof (u as { delayMs?: unknown }).delayMs === "number";

export interface GateStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export class ArxivGate extends Context.Service<
  ArxivGate,
  { readonly acquire: Effect.Effect<void> }
>()("@arxivv/arxiv/ArxivGate") {
  static readonly makeLocal = Effect.fnUntraced(function* (options: ArxivGateOptions) {
    const lock = yield* Semaphore.make(1);
    let state: TokenBucketState = { tokens: options.burst, last: yield* Clock.currentTimeMillis };
    const acquire = lock.withPermits(1)(
      Effect.gen(function* () {
        const next = tokenBucketAcquire(state, yield* Clock.currentTimeMillis, options);
        state = next.state;
        if (next.delayMs > 0) yield* Effect.sleep(next.delayMs);
      }),
    );
    return ArxivGate.of({ acquire });
  });

  static readonly layerLocal = (options: ArxivGateOptions) =>
    Layer.effect(ArxivGate, ArxivGate.makeLocal(options));

  /** Gate backed by the global `ArxivGate` Durable Object (decision 44). */
  static readonly layerDurableObject = (stub: GateStub, bucket: GateBucket = "build") =>
    Layer.succeed(
      ArxivGate,
      ArxivGate.of({
        acquire: Effect.gen(function* () {
          const body: unknown = yield* Effect.promise(() =>
            stub
              .fetch(`https://gate${GATE_ACQUIRE_PATH}?bucket=${bucket}`, { method: "POST" })
              .then((r) => r.json()),
          );
          const delayMs = isGateAcquireResponse(body) ? body.delayMs : 0;
          if (delayMs > 0) yield* Effect.sleep(delayMs);
        }),
      }),
    );

  static readonly layerNoop = Layer.succeed(ArxivGate, ArxivGate.of({ acquire: Effect.void }));
}
