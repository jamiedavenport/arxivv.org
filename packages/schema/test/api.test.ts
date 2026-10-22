import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { Job, Outline, PaperJson, Problem, jsonSchemas, problemStatus } from "../src/index.ts";

const stats = {
  errors: 0,
  sections: 1,
  paragraphs: 1,
  mathNodes: 0,
  mathWithoutLatex: 0,
  cites: 0,
  unresolvedCites: 0,
  figures: 0,
  figuresWithoutImages: 0,
};

const paper = {
  schema: 1,
  id: "1706.03762",
  version: 7,
  latestVersion: 7,
  idv: "1706.03762v7",
  urls: {
    arxiv: {
      abs: "https://arxiv.org/abs/1706.03762v7",
      pdf: "https://arxiv.org/pdf/1706.03762v7",
      html: "https://arxiv.org/html/1706.03762v7",
    },
    arxivv: {
      json: "https://arxivv.org/1706.03762v7.json",
      md: "https://arxivv.org/1706.03762v7.md",
      txt: "https://arxivv.org/1706.03762v7.txt",
      outline: "https://arxivv.org/1706.03762v7/outline.json",
    },
  },
  metadata: {
    title: "Attention Is All You Need",
    authors: "Ashish Vaswani, Noam Shazeer",
    abstract: "We propose.",
    categories: ["cs.CL", "cs.LG"],
    primaryCategory: "cs.CL",
    versions: [{ version: 1, submittedAt: "2017-06-12T17:57:34Z", sourceType: "D" }],
  },
  build: {
    source: "arxiv-html",
    builder: "0.1.0",
    builtAt: "2026-10-14T00:00:00Z",
    quality: { score: 1, stats },
  },
  tokens: { approx: 10, method: "chars/4" },
  content: {
    title: [{ type: "text", text: "Attention Is All You Need" }],
    authors: [],
    abstract: [],
    body: [],
    appendices: [],
    bibliography: [],
    footnotes: [],
  },
  inferred: { status: "pending", queuedAt: "2026-10-14T00:00:00Z" },
};

describe("PaperJson", () => {
  it("decodes a minimal valid object", () => {
    expect(Schema.decodeUnknownSync(PaperJson)(paper)).toEqual(paper);
  });

  it("rejects invalid ids, schema versions and quality scores", () => {
    const decode = Schema.decodeUnknownSync(PaperJson);
    expect(() => decode({ ...paper, id: "nope" })).toThrow("Expected");
    expect(() => decode({ ...paper, schema: 2 })).toThrow("Expected");
    expect(() =>
      decode({ ...paper, build: { ...paper.build, quality: { score: 1.5, stats } } }),
    ).toThrow("Expected");
  });
});

describe("other API schemas", () => {
  it("decodes a recursive outline", () => {
    const outline = {
      schema: 1,
      id: "1706.03762",
      version: 7,
      idv: "1706.03762v7",
      title: "T",
      authors: ["A"],
      primaryCategory: "cs.CL",
      submittedAt: "2017-06-12T17:57:34Z",
      inferred: { status: "pending" },
      tokens: { approx: 1, method: "chars/4" },
      abstract: "",
      sections: [
        {
          id: "S3",
          alias: "S3",
          number: "3",
          title: "Model",
          tokens: 5,
          children: [{ id: "S3.SS1", alias: "S3.1", title: "Enc", tokens: 2, children: [] }],
        },
      ],
      figures: [{ id: "S3.F1", number: "1", caption: "Arch" }],
      tables: [],
      equations: 0,
      references: 0,
    };
    expect(Schema.decodeUnknownSync(Outline)(outline)).toEqual(outline);
  });

  it("decodes problems and jobs", () => {
    expect(() =>
      Schema.decodeUnknownSync(Problem)({
        type: "https://arxivv.org/errors/x",
        title: "x",
        status: 400,
        code: "teapot",
      }),
    ).toThrow("Expected");
    expect(Schema.decodeUnknownSync(Job)({ type: "enrich", idv: "hep-th/9901001v1" })).toEqual({
      type: "enrich",
      idv: "hep-th/9901001v1",
    });
    expect(() => Schema.decodeUnknownSync(Job)({ type: "enrich", idv: "hep-th/9901001" })).toThrow(
      "Expected",
    );
  });

  it("maps error codes to HTTP statuses", () => {
    expect(problemStatus).toEqual({
      "invalid-id": 400,
      "invalid-query": 400,
      "not-found": 404,
      "no-html": 422,
      "rate-limited": 429,
      "build-failed": 500,
      upstream: 502,
    });
  });

  it("builds every published JSON Schema", () => {
    for (const doc of Object.values(jsonSchemas)) {
      expect(doc.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(doc["$ref"]).toBeUndefined();
    }
  });
});
