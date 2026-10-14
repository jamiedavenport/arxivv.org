import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { type Document, Quality, type QualityStats } from "@arxivv/schema";
import {
  BUILDER_VERSION,
  countTokens,
  listSections,
  resolveAnchor,
  scoreQuality,
  sectionAlias,
  slugify,
} from "../src/index.ts";

const clean: QualityStats = {
  errors: 0,
  sections: 5,
  paragraphs: 20,
  mathNodes: 10,
  mathWithoutLatex: 0,
  cites: 10,
  unresolvedCites: 0,
  figures: 2,
  figuresWithoutImages: 0,
};

describe("scoreQuality", () => {
  it("scores a clean build 1", () => {
    const quality = scoreQuality(clean);
    expect(Schema.decodeUnknownSync(Quality)(quality)).toEqual({ score: 1, stats: clean });
  });

  it("penalises a build without sections", () => {
    expect(scoreQuality({ ...clean, sections: 0 }).score).toBeLessThanOrEqual(0.4);
  });

  it("scores 0 without paragraphs", () => {
    expect(scoreQuality({ ...clean, paragraphs: 0 }).score).toBe(0);
  });

  it("applies each penalty and clamps", () => {
    expect(scoreQuality({ ...clean, errors: 5 }).score).toBeCloseTo(0.9);
    expect(scoreQuality({ ...clean, mathWithoutLatex: 5 }).score).toBeCloseTo(0.85);
    expect(scoreQuality({ ...clean, unresolvedCites: 10 }).score).toBeCloseTo(0.9);
    expect(scoreQuality({ ...clean, figuresWithoutImages: 1 }).score).toBeCloseTo(0.95);
    expect(scoreQuality({ ...clean, errors: 100, sections: 0 }).score).toBe(0);
  });
});

describe("helpers", () => {
  it("formats aliases and slugs", () => {
    expect(sectionAlias("S3.SS2")).toBe("S3.2");
    expect(sectionAlias("S3.SS2.SSS1")).toBe("S3.2.1");
    expect(sectionAlias("A1.SS2")).toBe("A1.2");
    expect(slugify("  Scaled Dot-Product Attention! ")).toBe("scaled-dot-product-attention");
  });

  it("counts tokens as chars/4", () => {
    expect(countTokens("abcde")).toEqual({ approx: 2, method: "chars/4" });
    expect(countTokens("")).toEqual({ approx: 0, method: "chars/4" });
    expect(BUILDER_VERSION).toBe("0.1.0");
  });

  it("resolves appendix aliases and lists sections", () => {
    const document: Document = {
      title: [],
      authors: [],
      abstract: [],
      body: [],
      appendices: [
        {
          type: "section",
          id: "A1",
          level: 1,
          number: "A",
          title: [{ type: "text", text: "Proofs" }],
          children: [
            {
              type: "section",
              id: "A1.SS2",
              level: 2,
              title: [{ type: "text", text: "Lemma 2" }],
              children: [],
            },
          ],
        },
      ],
      bibliography: [{ id: "bib.bib1", text: "x", content: [] }],
      footnotes: [{ id: "footnote1", content: [] }],
    };
    expect(resolveAnchor(document, "A1.2")?.node).toMatchObject({ type: "section", id: "A1.SS2" });
    expect(resolveAnchor(document, "lemma-2")?.kind).toBe("section");
    expect(resolveAnchor(document, "bib.bib1")?.kind).toBe("reference");
    expect(resolveAnchor(document, "footnote1")?.kind).toBe("footnote");
    expect(resolveAnchor(document, "missing")).toBeUndefined();
    expect(listSections(document)).toEqual([
      {
        id: "A1",
        alias: "A1",
        number: "A",
        title: "Proofs",
        level: 1,
        children: [{ id: "A1.SS2", alias: "A1.2", title: "Lemma 2", level: 2, children: [] }],
      },
    ]);
  });
});
