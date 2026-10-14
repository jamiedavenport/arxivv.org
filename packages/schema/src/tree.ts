import { Schema } from "effect";

export type InlineStyle = "emph" | "strong" | "code" | "sub" | "sup" | "smallcaps" | "underline";

export type Inline =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "span";
      readonly style: ReadonlyArray<InlineStyle>;
      readonly content: ReadonlyArray<Inline>;
    }
  | { readonly type: "math"; readonly id?: string; readonly latex: string }
  | {
      readonly type: "cite";
      readonly targets: ReadonlyArray<string>;
      readonly content: ReadonlyArray<Inline>;
    }
  | { readonly type: "ref"; readonly target: string; readonly content: ReadonlyArray<Inline> }
  | { readonly type: "link"; readonly href: string; readonly content: ReadonlyArray<Inline> }
  | { readonly type: "footnoteRef"; readonly target: string }
  | { readonly type: "break" };

export type Block =
  | {
      readonly type: "section";
      readonly id: string;
      readonly level: 1 | 2 | 3 | 4;
      readonly number?: string;
      readonly title: ReadonlyArray<Inline>;
      readonly children: ReadonlyArray<Block>;
    }
  | { readonly type: "paragraph"; readonly id?: string; readonly content: ReadonlyArray<Inline> }
  | {
      readonly type: "equation";
      readonly id: string;
      readonly number?: string;
      readonly latex: string;
    }
  | {
      readonly type: "figure";
      readonly id: string;
      readonly number?: string;
      readonly caption: ReadonlyArray<Inline>;
      readonly images: ReadonlyArray<Image>;
      readonly children?: ReadonlyArray<Block>;
    }
  | {
      readonly type: "table";
      readonly id: string;
      readonly number?: string;
      readonly caption: ReadonlyArray<Inline>;
      readonly rows: ReadonlyArray<ReadonlyArray<Cell>>;
    }
  | {
      readonly type: "list";
      readonly ordered: boolean;
      readonly items: ReadonlyArray<ReadonlyArray<Block>>;
    }
  | {
      readonly type: "theorem";
      readonly id: string;
      readonly kind: string;
      readonly number?: string;
      readonly title?: ReadonlyArray<Inline>;
      readonly children: ReadonlyArray<Block>;
    }
  | { readonly type: "code"; readonly language?: string; readonly text: string }
  | { readonly type: "quote"; readonly children: ReadonlyArray<Block> }
  | { readonly type: "raw"; readonly markdown: string };

const InlineRef = Schema.suspend((): Schema.Codec<Inline> => Inline);
const BlockRef = Schema.suspend((): Schema.Codec<Block> => Block);
const Inlines = Schema.Array(InlineRef);
const Blocks = Schema.Array(BlockRef);

export const InlineStyle = Schema.Literals([
  "emph",
  "strong",
  "code",
  "sub",
  "sup",
  "smallcaps",
  "underline",
]).annotate({ identifier: "InlineStyle", description: "Inline formatting style" });

const node = <Type extends string, Fields extends Schema.Struct.Fields>(
  type: Type,
  identifier: string,
  description: string,
  fields: Fields,
) => Schema.Struct({ type: Schema.Literal(type), ...fields }).annotate({ identifier, description });

export const Image = Schema.Struct({
  src: Schema.String.annotate({
    description: "Path relative to the version's asset root, e.g. `Figures/ModalNet-21.png`",
  }),
  alt: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Image", description: "An image inside a figure" });
export type Image = typeof Image.Type;

export const Cell = Schema.Struct({
  content: Inlines,
  header: Schema.Boolean,
  colspan: Schema.optionalKey(Schema.Int),
  rowspan: Schema.optionalKey(Schema.Int),
}).annotate({ identifier: "Cell", description: "A table cell" });
export type Cell = typeof Cell.Type;

export const Inline: Schema.Codec<Inline> = Schema.Union([
  node("text", "TextInline", "Plain text", { text: Schema.String }),
  node("span", "SpanInline", "Formatted inline content", {
    style: Schema.Array(InlineStyle),
    content: Inlines,
  }),
  node("math", "MathInline", "Inline math; `latex` comes from the LaTeXML alttext", {
    id: Schema.optionalKey(Schema.String),
    latex: Schema.String,
  }),
  node("cite", "CiteInline", "Citation of bibliography entries", {
    targets: Schema.Array(Schema.String).annotate({ description: "Bibliography ids" }),
    content: Inlines,
  }),
  node("ref", "RefInline", "Cross-reference to any node id", {
    target: Schema.String,
    content: Inlines,
  }),
  node("link", "LinkInline", "Hyperlink", { href: Schema.String, content: Inlines }),
  node("footnoteRef", "FootnoteRefInline", "Reference to an entry in `Document.footnotes`", {
    target: Schema.String,
  }),
  node("break", "BreakInline", "Line break", {}),
]).annotate({ identifier: "Inline", description: "Inline content node" });

export const Block: Schema.Codec<Block> = Schema.Union([
  node("section", "SectionBlock", "Section (level 1-4) with its nested content", {
    id: Schema.String,
    level: Schema.Literals([1, 2, 3, 4]),
    number: Schema.optionalKey(Schema.String),
    title: Inlines,
    children: Blocks,
  }),
  node("paragraph", "ParagraphBlock", "Paragraph", {
    id: Schema.optionalKey(Schema.String),
    content: Inlines,
  }),
  node("equation", "EquationBlock", "Display equation", {
    id: Schema.String,
    number: Schema.optionalKey(Schema.String),
    latex: Schema.String,
  }),
  node("figure", "FigureBlock", "Figure; `children` holds subfigures", {
    id: Schema.String,
    number: Schema.optionalKey(Schema.String),
    caption: Inlines,
    images: Schema.Array(Image),
    children: Schema.optionalKey(Blocks),
  }),
  node("table", "TableBlock", "Table as rows of cells", {
    id: Schema.String,
    number: Schema.optionalKey(Schema.String),
    caption: Inlines,
    rows: Schema.Array(Schema.Array(Cell)),
  }),
  node("list", "ListBlock", "Ordered or unordered list; each item is a list of blocks", {
    ordered: Schema.Boolean,
    items: Schema.Array(Blocks),
  }),
  node(
    "theorem",
    "TheoremBlock",
    "Theorem-like environment (theorem, lemma, proof, definition, ...)",
    {
      id: Schema.String,
      kind: Schema.String,
      number: Schema.optionalKey(Schema.String),
      title: Schema.optionalKey(Inlines),
      children: Blocks,
    },
  ),
  node("code", "CodeBlock", "Code listing or verbatim text", {
    language: Schema.optionalKey(Schema.String),
    text: Schema.String,
  }),
  node("quote", "QuoteBlock", "Block quotation", { children: Blocks }),
  node("raw", "RawBlock", "Unrecognised element converted best-effort to markdown", {
    markdown: Schema.String,
  }),
]).annotate({ identifier: "Block", description: "Block content node" });

export const Author = Schema.Struct({
  name: Schema.String,
  affiliations: Schema.optionalKey(Schema.Array(Schema.String)),
  email: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Author", description: "Paper author as rendered in the paper" });
export type Author = typeof Author.Type;

export const Reference = Schema.Struct({
  id: Schema.String,
  number: Schema.optionalKey(Schema.String),
  text: Schema.String.annotate({ description: "Plain text of the bibliography entry" }),
  content: Inlines,
  arxivId: Schema.optionalKey(Schema.String),
  doi: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Reference", description: "Bibliography entry" });
export type Reference = typeof Reference.Type;

export const Footnote = Schema.Struct({
  id: Schema.String,
  number: Schema.optionalKey(Schema.String),
  content: Blocks,
}).annotate({ identifier: "Footnote", description: "Footnote body" });
export type Footnote = typeof Footnote.Type;

export const Document = Schema.Struct({
  title: Inlines,
  authors: Schema.Array(Author),
  abstract: Blocks,
  body: Blocks,
  appendices: Blocks,
  bibliography: Schema.Array(Reference),
  footnotes: Schema.Array(Footnote),
}).annotate({ identifier: "Document", description: "Document tree of one paper version" });
export type Document = typeof Document.Type;
