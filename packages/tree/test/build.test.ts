import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { type Block, Document, Idv } from "@arxivv/schema";
import { buildTree, inlineToText, resolveAnchor, scoreQuality } from "../src/index.ts";
import { walkBlocks } from "../src/walk.ts";
import {
  FIXTURE_NAMES,
  type FixtureName,
  blockAt,
  isBlockOf,
  load,
  paragraphText,
} from "./helpers.ts";

const decode = Schema.decodeUnknownSync(Document);

const blocksOfType = <T extends Block["type"]>(name: FixtureName, type: T) => {
  const { document } = load(name);
  const out: Array<Extract<Block, { type: T }>> = [];
  walkBlocks([...document.body, ...document.appendices], (block) => {
    if (isBlockOf(block, type)) out.push(block);
  });
  return out;
};

const sectionTitles = (blocks: ReadonlyArray<Block>) =>
  blocks.flatMap((b) =>
    b.type === "section" ? [`${b.number ?? ""} ${inlineToText(b.title)}`] : [],
  );

describe("every fixture", () => {
  it.each(FIXTURE_NAMES)("%s decodes as a Document", (name) => {
    const { document } = load(name);
    expect(decode(document)).toEqual(document);
  });

  it.each(FIXTURE_NAMES)("%s round-trips through JSON", (name) => {
    const { document } = load(name);
    expect(decode(JSON.parse(JSON.stringify(document)))).toEqual(document);
  });
});

describe("1706.03762v7 (Transformer)", () => {
  const { document, stats } = load("attention");

  it("extracts title, authors and abstract", () => {
    expect(inlineToText(document.title)).toBe("Attention Is All You Need");
    expect(document.authors).toHaveLength(8);
    expect(document.authors[0]).toEqual({
      name: "Ashish Vaswani",
      affiliations: ["Google Brain"],
      email: "avaswani@google.com",
    });
    expect(document.authors[7]?.name).toBe("Illia Polosukhin");
    expect(document.abstract).toHaveLength(1);
    expect(paragraphText(document.abstract[0])).toMatch(
      /^The dominant sequence transduction models/u,
    );
  });

  it("has sections 1-7 and the trailing unnumbered section", () => {
    expect(sectionTitles(document.body)).toEqual([
      "1 Introduction",
      "2 Background",
      "3 Model Architecture",
      "4 Why Self-Attention",
      "5 Training",
      "6 Results",
      "7 Conclusion",
      " Attention Visualizations",
    ]);
  });

  it("nests subsections with numbers and ids", () => {
    expect(resolveAnchor(document, "S3.SS2")?.kind).toBe("section");
    const node = blockAt(document, "S3.SS2", "section");
    expect(node.level).toBe(2);
    expect(node.number).toBe("3.2");
    expect(inlineToText(node.title)).toBe("Attention");
    expect(resolveAnchor(document, "S3.2")?.node).toBe(node);
    expect(resolveAnchor(document, "attention")?.node).toBe(node);
    expect(blockAt(document, "S3.SS1.SSS0.Px1", "section").level).toBe(4);
  });

  it("extracts figures with images relative to the asset root", () => {
    const f1 = resolveAnchor(document, "S3.F1");
    expect(f1?.kind).toBe("figure");
    expect(resolveAnchor(document, "F1")?.node).toBe(f1?.node);
    expect(f1?.node).toMatchObject({
      type: "figure",
      number: "1",
      images: [{ src: "Figures/ModalNet-21.png" }],
    });
    const f2 = blockAt(document, "F2", "figure");
    expect(f2.images.map((i) => i.src)).toEqual([
      "Figures/ModalNet-19.png",
      "Figures/ModalNet-20.png",
    ]);
  });

  it("extracts tables with header cells", () => {
    const tables = blocksOfType("attention", "table");
    expect(tables.map((t) => t.id)).toEqual(["S4.T1", "S6.T2", "S6.T3", "S6.T4"]);
    const t1 = tables[0];
    expect(t1?.number).toBe("1");
    expect(t1?.rows[0]?.every((c) => c.header)).toBe(true);
    expect(inlineToText(t1?.rows[0]?.[0]?.content ?? [])).toBe("Layer Type");
    expect(blockAt(document, "T3", "table").id).toBe("S6.T3");
  });

  it("extracts display equations with LaTeX and numbers", () => {
    const equations = blocksOfType("attention", "equation");
    expect(equations.every((e) => e.latex.length > 0)).toBe(true);
    expect(equations.find((e) => e.id === "S3.E1")).toEqual({
      type: "equation",
      id: "S3.E1",
      number: "1",
      latex: String.raw`\mathrm{Attention}(Q,K,V)=\mathrm{softmax}(\frac{QK^{T}}{\sqrt{d_{k}}})V`,
    });
    expect(equations.filter((e) => e.number !== undefined).map((e) => e.number)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(equations.find((e) => e.id === "S3.Ex1")?.latex).toBe(
      String.raw`\mathrm{MultiHead}(Q,K,V) =\mathrm{Concat}(\mathrm{head_{1}},...,\mathrm{head_{h}})W^{O}`,
    );
    expect(blockAt(document, "E2", "equation").id).toBe("S3.E2");
  });

  it("extracts citations, refs, inline math and footnotes", () => {
    const p = blockAt(document, "S1.p1.1", "paragraph");
    expect(p.content).toContainEqual({
      type: "cite",
      targets: ["bib.bib13"],
      content: [{ type: "text", text: "[13]" }],
    });
    const s2 = blockAt(document, "S2.p1.1", "paragraph");
    expect(s2.content).toContainEqual({
      type: "ref",
      target: "S3.SS2",
      content: [{ type: "text", text: "3.2" }],
    });
    const math = blockAt(document, "S1.p2.1", "paragraph");
    expect(math.content).toContainEqual({ type: "math", id: "S1.p2.m1", latex: "h_{t}" });
    expect(document.footnotes.map((f) => [f.id, f.number])).toEqual([
      ["footnote1", "1"],
      ["footnote2", "2"],
    ]);
    expect(paragraphText(document.footnotes[1]?.content[0])).toMatch(/^We used values of 2\.8/u);
  });

  it("extracts the bibliography", () => {
    expect(document.bibliography).toHaveLength(40);
    expect(document.bibliography[0]).toMatchObject({
      id: "bib.bib1",
      number: "1",
      arxivId: "1607.06450",
    });
    expect(document.bibliography[0]?.text).toBe(
      "Jimmy Lei Ba, Jamie Ryan Kiros, and Geoffrey E Hinton. Layer normalization. arXiv preprint arXiv:1607.06450, 2016.",
    );
    expect(document.bibliography[1]?.arxivId).toBe("1409.0473");
  });

  it("collects quality stats", () => {
    expect(stats).toMatchObject({
      errors: 0,
      sections: 28,
      mathWithoutLatex: 0,
      cites: 63,
      unresolvedCites: 0,
      figures: 5,
      figuresWithoutImages: 0,
    });
    expect(stats.paragraphs).toBeGreaterThan(50);
    expect(scoreQuality(stats).score).toBe(1);
  });
});

describe("2610.13987v1 (theorems)", () => {
  const { document, stats } = load("theorems");

  it("extracts theorem-like environments and proofs", () => {
    const theorems = blocksOfType("theorems", "theorem");
    expect(theorems.map((t) => [t.kind, t.number ?? null])).toEqual([
      ["defn", "1"],
      ["defn", "2"],
      ["conj", "3"],
      ["theorem", "4"],
      ["proposition", "5"],
      ["proof", null],
      ["theorem", "6"],
      ["proposition", "7"],
      ["proposition", "8"],
      ["proof", null],
      ["proof", null],
      ["defn", "9"],
      ["conj", "10"],
    ]);
    expect(theorems[0]?.id).toBe("Thmtheorem1");
    expect(theorems[0]?.title).toBeUndefined();
    expect(inlineToText(theorems[10]?.title ?? [])).toBe("Proof of Theorem 4");
    expect(theorems[3]?.children.length).toBeGreaterThan(0);
    expect(resolveAnchor(document, "Thmtheorem4")?.kind).toBe("theorem");
  });

  it("uses alphanumeric bibliography labels", () => {
    expect(document.bibliography.map((r) => r.number)).toEqual([
      "AKRS14",
      "AS05",
      "AS25",
      "Mub02",
      "Wu26",
    ]);
    expect(stats.unresolvedCites).toBe(0);
  });
});

describe("2305.10601v2 (code and lists)", () => {
  const { document } = load("tot");

  it("extracts code listings and verbatim blocks", () => {
    const code = blocksOfType("tot", "code");
    expect(code).toHaveLength(3);
    expect(code[0]?.text.split("\n")).toHaveLength(8);
    expect(code[0]?.text).toMatch(/^Input x, LM p_\{\\theta\}/u);
    expect(code[2]?.text).toMatch(/^# define the answer format of new tasks\ngsm8k_format/u);
  });

  it("extracts ordered and unordered lists", () => {
    const lists = blocksOfType("tot", "list");
    expect(lists.filter((l) => l.ordered)).toHaveLength(3);
    expect(lists.filter((l) => !l.ordered)).toHaveLength(1);
    expect(lists[0]?.items).toHaveLength(2);
  });

  it("extracts quotes, appendices and SVG figures", () => {
    expect(blocksOfType("tot", "quote")).toHaveLength(1);
    expect(sectionTitles(document.appendices)).toEqual([
      "A Code, Prompts, Trajectories",
      "B Additional Experiment Results",
    ]);
    expect(blockAt(document, "A2.2", "section").id).toBe("A2.SS2");
    expect(resolveAnchor(document, "S1.F1")?.node).toMatchObject({
      images: [{ src: "teaser.svg" }],
    });
  });

  it("turns tabular figure panels into tables", () => {
    expect(resolveAnchor(document, "S4.F3.fig1")?.node).toMatchObject({
      type: "table",
      number: "2",
    });
    expect(blockAt(document, "T2", "table").id).toBe("S4.F3.fig1");
  });
});

describe("hep-th/9901001v1 (1999)", () => {
  const { document, stats } = load("hepth");

  it("extracts title without the report-number box", () => {
    expect(inlineToText(document.title)).toBe(
      "String Junctions and Their Duals in Heterotic String Theory",
    );
    expect(document.authors[0]?.name).toBe("Yosuke Imamura");
  });

  it("extracts numbered equations including eqnarray groups", () => {
    const equations = blocksOfType("hepth", "equation");
    expect(equations.every((e) => e.latex.length > 0)).toBe(true);
    expect(equations.find((e) => e.id === "S3.E27")).toMatchObject({ number: "27" });
    expect(stats.mathWithoutLatex).toBe(0);
  });

  it("penalises figures without images", () => {
    expect(stats.figuresWithoutImages).toBe(4);
    expect(scoreQuality(stats).score).toBeCloseTo(0.9);
  });
});

describe("2401.00001v1", () => {
  const { document } = load("sectors");

  it("promotes an unnumbered Abstract section to the abstract", () => {
    expect(document.abstract.length).toBeGreaterThan(0);
    expect(sectionTitles(document.body)[0]).toBe("1 Introduction");
  });

  it("turns bare graphics and tabulars into figures and tables", () => {
    expect(resolveAnchor(document, "S2.p1.g1")?.kind).toBe("figure");
    expect(resolveAnchor(document, "S3.SS1.SSS2.p1.2")?.kind).toBe("table");
  });
});

describe("1412.6980v9 (includepdf shell)", () => {
  it("yields an empty body and quality 0", () => {
    const { document, stats } = load("adam");
    expect(document.body).toEqual([]);
    expect(stats.paragraphs).toBe(0);
    expect(scoreQuality(stats).score).toBe(0);
  });
});

describe("malformed input", () => {
  const idv = Idv.make("1234.56789v1");

  it.each(["", "<html><body>hello", "<div class='ltx_document'><section class='ltx_section'><p>"])(
    "returns a valid document for %j",
    (html) => {
      const { document, stats } = buildTree(html, { idv });
      expect(decode(document)).toEqual(document);
      expect(scoreQuality(stats).score).toBeGreaterThanOrEqual(0);
    },
  );

  it("counts and drops ltx_ERROR, math without LaTeX and unresolved cites", () => {
    const html = `<article class="ltx_document"><section id="S1" class="ltx_section">
      <h2 class="ltx_title"><span class="ltx_tag">1</span>Intro</h2>
      <div id="S1.p1" class="ltx_para"><p class="ltx_p">A <span class="ltx_ERROR">\\foo</span>
      <math id="m1"></math> and <cite class="ltx_cite">[<a href="#bib.bib9">9</a>]</cite>.<br>Next</p></div>
      </section></article>`;
    const { document, stats } = buildTree(html, { idv });
    expect(stats).toMatchObject({
      errors: 1,
      mathNodes: 1,
      mathWithoutLatex: 1,
      cites: 1,
      unresolvedCites: 1,
    });
    expect(document.body[0]).toMatchObject({
      id: "S1",
      number: "1",
      title: [{ type: "text", text: "Intro" }],
      children: [
        {
          type: "paragraph",
          id: "S1.p1",
          content: [
            { type: "text", text: "A " },
            { type: "math", id: "m1", latex: "" },
            { type: "text", text: " and " },
            { type: "cite", targets: ["bib.bib9"] },
            { type: "text", text: "." },
            { type: "break" },
            { type: "text", text: "Next" },
          ],
        },
      ],
    });
  });
});
