import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { Inferred, InferredFields, toJsonSchema } from "../src/index.ts";

const fields = {
  tldr: "Transformers.",
  contributions: ["Attention only"],
  paperType: "method",
  entities: {
    tasks: ["MT"],
    methods: ["Transformer"],
    datasets: ["WMT14"],
    metrics: ["BLEU"],
    models: [],
  },
  results: [{ benchmark: "WMT14 En-De", metric: "BLEU", value: "28.4", baseline: "26.3" }],
  artifacts: [{ kind: "code", url: "https://github.com/tensorflow/tensor2tensor" }],
};

describe("Inferred", () => {
  const decode = Schema.decodeUnknownSync(Inferred);

  it("decodes pending", () => {
    expect(decode({ status: "pending", queuedAt: "2026-10-14T00:00:00Z" })).toEqual({
      status: "pending",
      queuedAt: "2026-10-14T00:00:00Z",
    });
  });

  it("decodes failed", () => {
    const value = decode({ status: "failed", error: "boom", failedAt: "2026-10-14T00:00:00Z" });
    expect(value.status).toBe("failed");
  });

  it("decodes ready", () => {
    const value = decode({
      status: "ready",
      models: [
        {
          model: "claude-haiku-4-5",
          fields: ["tldr", "contributions", "paperType", "entities", "artifacts"],
        },
        { model: "claude-sonnet-5-5", fields: ["results"] },
      ],
      promptVersion: "2026-10-14.1",
      generatedAt: "2026-10-14T00:00:00Z",
      fields,
    });
    expect(value.status === "ready" && value.fields.paperType).toBe("method");
  });

  it("rejects mismatched shapes", () => {
    expect(() =>
      decode({ status: "ready", model: "m", promptVersion: "p", generatedAt: "g", fields }),
    ).toThrow("Missing key");
    expect(() => decode({ status: "ready", queuedAt: "x" })).toThrow("Missing key");
    expect(() => decode({ status: "done" })).toThrow("Expected");
    expect(() =>
      decode({
        status: "ready",
        models: [],
        promptVersion: "p",
        generatedAt: "g",
        fields: { ...fields, paperType: "essay" },
      }),
    ).toThrow("Expected");
  });
});

const collectRefs = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) for (const item of value) collectRefs(item, out);
  else if (typeof value === "object" && value !== null)
    for (const [key, item] of Object.entries(value)) {
      if (key === "$ref" && typeof item === "string") out.push(item);
      else collectRefs(item, out);
    }
  return out;
};

describe("toJsonSchema", () => {
  it("emits a standalone draft 2020-12 document for InferredFields", () => {
    const doc: any = toJsonSchema(InferredFields);
    expect(doc.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(doc.type).toBe("object");
    expect(doc.properties.paperType.enum).toEqual([
      "method",
      "benchmark",
      "survey",
      "theory",
      "position",
      "dataset",
      "other",
    ]);
    for (const ref of collectRefs(doc)) {
      expect(ref.startsWith("#/$defs/")).toBe(true);
      expect(doc.$defs?.[ref.slice("#/$defs/".length)]).toBeDefined();
    }
  });
});
