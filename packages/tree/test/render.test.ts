import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { FigureJson, Idv, Outline, PaperId, TableJson } from "@arxivv/schema";
import {
  listFigures,
  renderMarkdown,
  renderOutline,
  renderSection,
  renderText,
} from "../src/index.ts";
import { FIXTURES, load } from "./helpers.ts";

const idv = Idv.make("1706.03762v7");
const { document } = load("attention");
const markdown = renderMarkdown({ document, idv, assetBaseUrl: "assets" });

const head = (text: string, lines = 60) => text.split("\n").slice(0, lines).join("\n");

describe("renderMarkdown", () => {
  it("renders front matter from metadata when given", () => {
    const md = renderMarkdown({
      document,
      idv,
      assetBaseUrl: "assets",
      metadata: { title: "T", authors: "A, B", date: "2017-06-12", categories: ["cs.CL", "cs.LG"] },
    });
    expect(head(md, 10)).toBe(
      [
        "---",
        'arxiv: "1706.03762"',
        "version: 7",
        'title: "T"',
        'authors: "A, B"',
        'date: "2017-06-12"',
        'categories: ["cs.CL", "cs.LG"]',
        'url: "https://arxiv.org/abs/1706.03762v7"',
        "---",
        "",
      ].join("\n"),
    );
  });

  it("renders headings, math, tables, figures, footnotes and references", () => {
    expect(markdown).toContain("# Attention Is All You Need\n\n## Abstract\n\n");
    expect(markdown).toContain("## 1 Introduction {#S1}");
    expect(markdown).toContain("## 3.2 Attention {#S3.SS2}");
    expect(markdown).toMatch(/^### 3\.2 Attention \{#S3\.SS2\}$/mu);
    expect(markdown).toContain(String.raw`$$\mathrm{FFN}(x)=\max(0,xW_{1}+b_{1})W_{2}+b_{2}$$ (2)`);
    expect(markdown).toMatch(
      /^\| Layer Type \| Complexity per Layer \| Sequential \| Maximum Path Length \|$/mu,
    );
    expect(markdown).toContain("| --- | --- | --- | --- |");
    expect(markdown).toContain(
      "![The Transformer - model architecture.](assets/Figures/ModalNet-21.png)\n\n*Figure 1: The Transformer - model architecture.*",
    );
    expect(markdown).toContain("[^footnote1]");
    expect(markdown).toMatch(/^\[\^footnote2\]: We used values/mu);
    expect(markdown).toContain("## References\n\n1. Jimmy Lei Ba");
    expect(markdown).toContain("in section [3.2](#S3.SS2)");
    expect(markdown).toContain("long short-term memory [13]");
  });

  it("is clean", () => {
    expect(markdown).not.toMatch(/[ \t]+$/mu);
    expect(markdown).not.toMatch(/\n{3,}/u);
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("matches the 1706.03762v7 snapshot", () => {
    expect(head(markdown)).toMatchSnapshot();
  });

  it("matches the 2610.13987v1 snapshot", () => {
    const md = renderMarkdown({
      document: load("theorems").document,
      idv: FIXTURES.theorems.idv,
      assetBaseUrl: "assets",
    });
    expect(head(md)).toMatchSnapshot();
  });
});

describe("renderSection", () => {
  it("renders one section by id, alias or slug", () => {
    const section = renderSection(document, "S3.SS2", { assetBaseUrl: "assets" }) ?? "";
    expect(section.startsWith("### 3.2 Attention {#S3.SS2}\n")).toBe(true);
    expect(section).toContain("#### 3.2.1 Scaled Dot-Product Attention {#S3.SS2.SSS1}");
    expect(section).not.toContain("{#S3.SS3}");
    expect(section).toMatch(/^\[\^footnote1\]: /mu);
    expect(renderSection(document, "S3.2", { assetBaseUrl: "assets" })).toBe(section);
    expect(renderSection(document, "attention", { assetBaseUrl: "assets" })).toBe(section);
    expect(renderSection(document, "S3.F1", { assetBaseUrl: "assets" })).toBeUndefined();
    expect(renderSection(document, "nope", { assetBaseUrl: "assets" })).toBeUndefined();
  });
});

describe("renderText", () => {
  it("strips markdown formatting", () => {
    const text = renderText(document);
    expect(text.startsWith("Attention Is All You Need\n")).toBe(true);
    expect(text).not.toContain("#");
    expect(text).not.toContain("$$");
    expect(text).not.toContain("**");
    expect(text).toContain("\n3.2 Attention\n");
    expect(text).toContain(String.raw`\mathrm{FFN}(x)=\max(0,xW_{1}+b_{1})W_{2}+b_{2} (2)`);
    expect(text).toContain("[footnote 1]");
  });
});

describe("renderOutline", () => {
  const outline = renderOutline({
    document,
    id: PaperId.make("1706.03762"),
    version: 7,
    idv,
    title: "Attention Is All You Need",
    authors: ["Ashish Vaswani"],
    primaryCategory: "cs.CL",
    submittedAt: "2017-06-12T17:57:34Z",
    abstract: "The dominant sequence transduction models...",
    inferred: { status: "pending" },
  });

  it("decodes as an Outline", () => {
    expect(Schema.decodeUnknownSync(Outline)(outline)).toEqual(outline);
  });

  it("nests sections with positive token counts", () => {
    expect(outline.sections.map((s) => s.alias)).toEqual([
      "S1",
      "S2",
      "S3",
      "S4",
      "S5",
      "S6",
      "S7",
      "Sx1",
    ]);
    const s3 = outline.sections[2];
    expect(s3?.children.map((c) => c.alias)).toEqual(["S3.1", "S3.2", "S3.3", "S3.4", "S3.5"]);
    expect(s3?.children[1]).toMatchObject({ id: "S3.SS2", number: "3.2", title: "Attention" });
    expect(s3?.children[1]?.children.map((c) => c.id)).toEqual([
      "S3.SS2.SSS1",
      "S3.SS2.SSS2",
      "S3.SS2.SSS3",
    ]);
    const all = outline.sections.flatMap(function flat(s): Array<typeof s> {
      return [s, ...s.children.flatMap(flat)];
    });
    expect(all.every((s) => s.tokens > 0)).toBe(true);
    expect(s3?.tokens).toBeGreaterThan(s3?.children[1]?.tokens ?? Infinity);
    expect(outline.tokens.approx).toBeGreaterThan(s3?.tokens ?? Infinity);
    expect(outline.tokens.method).toBe("chars/4");
  });

  it("lists floats and counts", () => {
    expect(outline.figures.map((f) => f.id)).toEqual([
      "S3.F1",
      "S3.F2",
      "Sx1.F3",
      "Sx1.F4",
      "Sx1.F5",
    ]);
    expect(outline.figures[0]).toEqual({
      id: "S3.F1",
      number: "1",
      caption: "The Transformer - model architecture.",
    });
    expect(outline.tables).toHaveLength(4);
    expect(outline.equations).toBe(7);
    expect(outline.references).toBe(40);
  });
});

const subfigure = (id: string, src: string) => ({
  type: "figure" as const,
  id,
  caption: [],
  images: [{ src }],
});

describe("listFigures", () => {
  const { figures, tables } = listFigures(document, {
    idv,
    assetBaseUrl: "https://assets.arxivv.org/1706.03762v7",
  });

  it("returns schema-valid figures and tables", () => {
    expect(figures.map((f) => Schema.decodeUnknownSync(FigureJson)(f))).toEqual(figures);
    expect(tables.map((t) => Schema.decodeUnknownSync(TableJson)(t))).toEqual(tables);
  });

  it("builds image URLs and back-references", () => {
    expect(figures[0]).toMatchObject({
      id: "S3.F1",
      images: [{ url: "https://assets.arxivv.org/1706.03762v7/Figures/ModalNet-21.png" }],
      referencedBy: ["S3.p2.1"],
    });
    expect(figures[1]?.referencedBy).toEqual([
      "S3.SS2.SSS1.p1.1",
      "S3.SS2.SSS2.p1.1",
      "S3.I1.i3.p1.1",
    ]);
    expect(tables.find((t) => t.id === "S6.T3")?.referencedBy).toContain("S6.SS2.p1.1");
  });

  it("lists subfigures separately without rolling their images into the parent", () => {
    const nested = listFigures(
      {
        ...document,
        body: [
          {
            type: "figure",
            id: "S1.F1",
            number: "1",
            caption: [],
            images: [{ src: "own.png" }],
            children: [subfigure("S1.F1.sf1", "a.png"), subfigure("S1.F1.sf2", "b.png")],
          },
        ],
        appendices: [],
      },
      { idv, assetBaseUrl: "https://x/" },
    ).figures;
    expect(nested.map((f) => [f.id, f.images.map((img) => img.url)])).toEqual([
      ["S1.F1", ["https://x/own.png"]],
      ["S1.F1.sf1", ["https://x/a.png"]],
      ["S1.F1.sf2", ["https://x/b.png"]],
    ]);
  });
});
