import type { JsonSchema } from "effect";
import { Schema } from "effect";
import {
  FiguresJson,
  MetadataJson,
  Outline,
  PaperJson,
  PapersJson,
  Problem,
  ReferencesJson,
} from "./api.ts";
import { InferredFields } from "./stored.ts";

export interface JsonSchemaDocument extends JsonSchema.JsonSchema {
  readonly $schema: "https://json-schema.org/draft/2020-12/schema";
  readonly $defs?: JsonSchema.Definitions;
}

const DEFS = "#/$defs/";

export const toJsonSchema = (
  schema: Schema.Top,
  options?: Schema.ToJsonSchemaOptions,
): JsonSchemaDocument => {
  const document = Schema.toJsonSchemaDocument(schema, options);
  const defs: Record<string, JsonSchema.JsonSchema> = { ...document.definitions };
  let root = document.schema;
  const ref = root["$ref"];
  if (Object.keys(root).length === 1 && typeof ref === "string" && ref.startsWith(DEFS)) {
    const name = ref.slice(DEFS.length);
    const target = defs[name];
    if (target !== undefined) {
      root = target;
      if (!JSON.stringify(defs).includes(`"${ref}"`)) delete defs[name];
    }
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...root,
    ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
  };
};

const cached = new Map<Schema.Top, JsonSchemaDocument>();
const memo = (schema: Schema.Top): JsonSchemaDocument => {
  let document = cached.get(schema);
  if (document === undefined) {
    document = toJsonSchema(schema);
    cached.set(schema, document);
  }
  return document;
};

export const jsonSchemas = {
  get paper() {
    return memo(PaperJson);
  },
  get metadata() {
    return memo(MetadataJson);
  },
  get outline() {
    return memo(Outline);
  },
  get inferredFields() {
    return memo(InferredFields);
  },
  get references() {
    return memo(ReferencesJson);
  },
  get figures() {
    return memo(FiguresJson);
  },
  get papers() {
    return memo(PapersJson);
  },
  get problem() {
    return memo(Problem);
  },
};
