import { InferredFields, toJsonSchema } from "@arxivv/schema";
import { Schema } from "effect";

const { tldr, contributions, paperType, entities, artifacts, results } = InferredFields.fields;

export const HaikuFields = Schema.Struct({ tldr, contributions, paperType, entities, artifacts });
export type HaikuFields = typeof HaikuFields.Type;

export const SonnetFields = Schema.Struct({ results });
export type SonnetFields = typeof SonnetFields.Type;

/** JSON Schema for `output_config.format`: closed objects, no `$schema` key. */
export const outputSchema = (schema: Schema.Top): Record<string, unknown> => {
  const { $schema: _, ...rest } = toJsonSchema(schema, { onExcessProperty: "error" });
  return rest;
};
