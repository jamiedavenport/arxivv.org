import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { Document } from "../src/index.ts";

const doc: Document = {
  title: [{ type: "text", text: "Attention Is All You Need" }],
  authors: [{ name: "Ashish Vaswani", affiliations: ["Google Brain"], email: "a@example.com" }],
  abstract: [{ type: "paragraph", content: [{ type: "text", text: "We propose." }] }],
  body: [
    {
      type: "section",
      id: "S3",
      level: 1,
      number: "3",
      title: [{ type: "text", text: "Model" }],
      children: [
        {
          type: "paragraph",
          id: "S3.p1",
          content: [
            { type: "span", style: ["emph", "strong"], content: [{ type: "text", text: "Self" }] },
            { type: "math", id: "S3.p1.m1", latex: "d_k" },
            { type: "cite", targets: ["bib.bib12"], content: [{ type: "text", text: "[12]" }] },
            { type: "ref", target: "S3.F1", content: [{ type: "text", text: "Figure 1" }] },
            { type: "link", href: "https://example.com", content: [{ type: "text", text: "x" }] },
            { type: "footnoteRef", target: "footnote1" },
            { type: "break" },
          ],
        },
        { type: "equation", id: "S3.E1", number: "1", latex: "a=b" },
        {
          type: "figure",
          id: "S3.F1",
          number: "1",
          caption: [{ type: "text", text: "Arch" }],
          images: [{ src: "Figures/ModalNet-21.png", alt: "arch" }],
          children: [
            { type: "figure", id: "S3.F1.sf1", caption: [], images: [{ src: "Figures/a.png" }] },
          ],
        },
        {
          type: "table",
          id: "S3.T1",
          caption: [],
          rows: [[{ content: [{ type: "text", text: "h" }], header: true, colspan: 2 }]],
        },
        { type: "list", ordered: true, items: [[{ type: "raw", markdown: "**x**" }]] },
        {
          type: "theorem",
          id: "Thmthm1",
          kind: "lemma",
          title: [{ type: "text", text: "L" }],
          children: [{ type: "quote", children: [{ type: "code", language: "py", text: "x" }] }],
        },
      ],
    },
  ],
  appendices: [{ type: "section", id: "A1", level: 1, title: [], children: [] }],
  bibliography: [
    {
      id: "bib.bib12",
      number: "12",
      text: "Foo. arXiv:1234.5678",
      content: [{ type: "text", text: "Foo." }],
      arxivId: "1234.5678",
    },
  ],
  footnotes: [{ id: "footnote1", number: "1", content: [{ type: "paragraph", content: [] }] }],
};

const bad = (body: unknown) => () => Schema.decodeUnknownSync(Document)({ ...doc, body });

describe("Document", () => {
  it("round-trips through decode and encode", () => {
    const json: unknown = JSON.parse(JSON.stringify(doc));
    const decoded = Schema.decodeUnknownSync(Document)(json);
    expect(decoded).toEqual(doc);
    expect(Schema.encodeSync(Document)(decoded)).toEqual(json);
  });

  it("rejects unknown node types and bad levels", () => {
    expect(bad([{ type: "nope" }])).toThrow("Expected");
    expect(bad([{ type: "section", id: "S1", level: 5, title: [], children: [] }])).toThrow(
      "Expected",
    );
    expect(
      bad([{ type: "paragraph", content: [{ type: "span", style: ["bold"], content: [] }] }]),
    ).toThrow("Expected");
  });
});
