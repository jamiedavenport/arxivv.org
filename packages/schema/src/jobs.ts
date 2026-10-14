import { Schema } from "effect";
import { Idv } from "./ids.ts";

export const Job = Schema.Union([
  Schema.Struct({ type: Schema.Literal("mirror-assets"), idv: Idv }),
  Schema.Struct({ type: Schema.Literal("enrich"), idv: Idv }),
  Schema.Struct({ type: Schema.Literal("rebuild"), idv: Idv }),
]).annotate({ identifier: "Job", description: "Message on the `jobs` queue" });
export type Job = typeof Job.Type;
