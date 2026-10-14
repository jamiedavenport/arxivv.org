import {
  GATE_ACQUIRE_PATH,
  tokenBucketAcquire,
  type ArxivGateOptions,
  type GateAcquireResponse,
  type GateBucket,
  type TokenBucketState,
} from "@arxivv/arxiv";
import type { EdgeEnv } from "@arxivv/infra/env";
import { DurableObject } from "cloudflare:workers";

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** `build`: ARXIV_GATE_RPS / ARXIV_GATE_BURST; `proxy`: 10× the rate, 5× the burst. */
export const gateOptions = (env: EdgeEnv, bucket: GateBucket): ArxivGateOptions => {
  const rps = positive(env.ARXIV_GATE_RPS, 1);
  const burst = positive(env.ARXIV_GATE_BURST, 4);
  return bucket === "build" ? { rps, burst } : { rps: rps * 10, burst: burst * 5 };
};

const storageKey = (bucket: GateBucket) => `bucket:${bucket}`;

/** Global token bucket for outbound arXiv requests (decision 44), state written through to storage. */
export class ArxivGate extends DurableObject<EdgeEnv> {
  readonly #state = new Map<GateBucket, TokenBucketState>();

  constructor(ctx: DurableObjectState, env: EdgeEnv) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const buckets = ["build", "proxy"] as const;
      const stored = await ctx.storage.get<TokenBucketState>(buckets.map(storageKey));
      for (const bucket of buckets) {
        const state = stored.get(storageKey(bucket));
        if (state !== undefined) this.#state.set(bucket, state);
      }
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== GATE_ACQUIRE_PATH) {
      return new Response("Not found", { status: 404 });
    }
    const bucket: GateBucket = url.searchParams.get("bucket") === "proxy" ? "proxy" : "build";
    const options = gateOptions(this.env, bucket);
    const now = Date.now();
    const current = this.#state.get(bucket) ?? { tokens: options.burst, last: now };
    const { state, delayMs } = tokenBucketAcquire(current, now, options);
    this.#state.set(bucket, state);
    await this.ctx.storage.put(storageKey(bucket), state);
    return Response.json({ delayMs } satisfies GateAcquireResponse);
  }
}
