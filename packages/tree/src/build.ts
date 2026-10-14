import type { Author, Block, Document, Footnote, Idv, Inline, QualityStats } from "@arxivv/schema";
import { removeElement } from "domutils";
import { reference, bibIds, bibItems } from "./bibliography.ts";
import { blockOf, blocksOf } from "./blocks.ts";
import { type Context, makeContext } from "./context.ts";
import { footnoteNumber, inlineToText, normalizeInlines, toInlines } from "./inline.ts";
import {
  type AnyNode,
  type ChildNode,
  type Element,
  collapse,
  findEvery,
  findFirst,
  hasAnyClass,
  hasClass,
  isTag,
  isText,
  parseHtml,
  textOf,
} from "./parse.ts";
import { contentBlocks, walkBlocks } from "./walk.ts";

export interface BuildOptions {
  readonly idv: Idv;
}

export interface BuildResult {
  readonly document: Document;
  readonly stats: QualityStats;
}

const EMPTY_STATS: QualityStats = {
  errors: 0,
  sections: 0,
  paragraphs: 0,
  mathNodes: 0,
  mathWithoutLatex: 0,
  cites: 0,
  unresolvedCites: 0,
  figures: 0,
  figuresWithoutImages: 0,
};

const emptyDocument = (): Document => ({
  title: [],
  authors: [],
  abstract: [],
  body: [],
  appendices: [],
  bibliography: [],
  footnotes: [],
});

const NOT_BODY = [
  "ltx_abstract",
  "ltx_bibliography",
  "ltx_appendix",
  "ltx_title_document",
  "ltx_authors",
  "ltx_dates",
  "ltx_TOC",
];

/** Build the document tree from arXiv LaTeXML HTML. Never throws. */
export const buildTree = (html: string, options: BuildOptions): BuildResult => {
  try {
    return build(html, options);
  } catch {
    return { document: emptyDocument(), stats: { ...EMPTY_STATS, errors: 1 } };
  }
};

const build = (html: string, options: BuildOptions): BuildResult => {
  const dom = parseHtml(html);
  const root =
    findFirst(dom, (e) => hasClass(e, "ltx_document")) ??
    findFirst(dom, (e) => hasClass(e, "ltx_page_content")) ??
    findFirst(dom, (e) => e.name === "body");
  if (root === undefined) return { document: emptyDocument(), stats: EMPTY_STATS };

  const items = bibItems(root);
  const ctx = makeContext(options.idv, bibIds(items));
  ctx.counts.errors = findEvery(root, (e) => hasClass(e, "ltx_ERROR")).length;

  const title = buildTitle(dom, root, ctx);
  const authors = buildAuthors(root);
  let abstract = buildAbstract(root, ctx);

  const bodyNodes: Array<ChildNode> = [];
  const appendices: Array<Block> = [];
  for (const node of root.children) {
    if (isTag(node) && hasClass(node, "ltx_appendix")) appendices.push(...blockOf(node, ctx));
    else if (!(isTag(node) && hasAnyClass(node, NOT_BODY))) bodyNodes.push(node);
  }
  let body = blocksOf(bodyNodes, ctx).filter((b) => !isIncludePdfStub(b));
  if (abstract.length === 0) {
    const index = body.findIndex((b) => b.type === "section");
    const first = body[index];
    if (
      first?.type === "section" &&
      first.number === undefined &&
      inlineToText(first.title).toLowerCase() === "abstract"
    ) {
      abstract = [...first.children];
      body = body.filter((_, i) => i !== index);
    }
  }

  const bibliography = items.map((item) => reference(item, ctx));
  const footnotes = drainFootnotes(ctx);
  const document: Document = {
    title,
    authors,
    abstract,
    body,
    appendices,
    bibliography,
    footnotes,
  };
  return { document, stats: collectStats(document, ctx) };
};

const buildTitle = (top: AnyNode, root: Element, ctx: Context): Array<Inline> => {
  const titleEl = findFirst(root, (e) => hasClass(e, "ltx_title_document"));
  if (titleEl !== undefined) {
    for (const parbox of findEvery(titleEl, (e) => hasClass(e, "ltx_parbox"))) {
      removeElement(parbox);
    }
    const inlines = toInlines(titleEl.children, ctx);
    return normalizeInlines(
      inlines.map((node) => (node.type === "break" ? { type: "text", text: " " } : node)),
    );
  }
  const fallback = findFirst(top, (e) => e.name === "title");
  const text = fallback === undefined ? "" : collapse(textOf(fallback));
  return text.length === 0 || text === "Untitled Document" ? [] : [{ type: "text", text }];
};

const isNote = (el: Element) => hasAnyClass(el, ["ltx_note", "ltx_ERROR"]);

const nameLines = (el: Element): Array<string> => {
  let text = "";
  const visit = (node: ChildNode) => {
    if (isText(node)) text += node.data;
    else if (isTag(node) && !isNote(node)) {
      if (node.name === "br") text += "\n";
      else if (node.name === "math") text += node.attribs["alttext"] ?? "";
      else node.children.forEach(visit);
    }
  };
  el.children.forEach(visit);
  return text
    .split("\n")
    .map(collapse)
    .filter((line) => line.length > 0);
};

const contactText = (el: Element): string =>
  collapse(textOf(el, (e) => hasAnyClass(e, ["ltx_contact_name", "ltx_note"])));

const buildAuthors = (root: Element): Array<Author> => {
  const creators = findEvery(root, (e) => hasClass(e, "ltx_creator"));
  const withRole = creators.filter((c) => hasClass(c, "ltx_role_author"));
  const authors: Array<Author> = [];
  for (const creator of withRole.length > 0 ? withRole : creators) {
    const person = findFirst(creator, (e) => hasClass(e, "ltx_personname"));
    const [name, ...rest] = person === undefined ? [] : nameLines(person);
    if (name === undefined) continue;
    const contacts = findEvery(creator, (e) => hasClass(e, "ltx_contact"));
    const affiliations = contacts
      .filter((c) => hasAnyClass(c, ["ltx_role_affiliation", "ltx_role_address"]))
      .map(contactText)
      .filter((a) => a.length > 0);
    const email = contacts
      .filter((c) => hasClass(c, "ltx_role_email"))
      .map((c) => contactText(c).replace(/^mailto:/u, ""))
      .find((e) => e.length > 0);
    const allAffiliations = affiliations.length > 0 ? affiliations : rest;
    authors.push({
      name,
      ...(allAffiliations.length > 0 ? { affiliations: allAffiliations } : {}),
      ...(email === undefined ? {} : { email }),
    });
  }
  return authors;
};

const buildAbstract = (root: Element, ctx: Context): Array<Block> => {
  const abstractEl = findFirst(root, (e) => hasClass(e, "ltx_abstract"));
  if (abstractEl === undefined) return [];
  return blocksOf(
    abstractEl.children.filter((c) => !(isTag(c) && hasClass(c, "ltx_title"))),
    ctx,
  );
};

const INCLUDE_PDF = /^see pages? \S+ of \S+\.pdf$/iu;

const isIncludePdfStub = (block: Block): boolean =>
  block.type === "paragraph" && INCLUDE_PDF.test(inlineToText(block.content));

const NOTE_CHROME = ["ltx_note_mark", "ltx_tag", "ltx_note_type"];

const drainFootnotes = (ctx: Context): Array<Footnote> => {
  const footnotes: Array<Footnote> = [];
  for (let next = ctx.pendingNotes.shift(); next !== undefined; next = ctx.pendingNotes.shift()) {
    const container = findFirst(next.el, (e) => hasClass(e, "ltx_note_content")) ?? next.el;
    const content = blocksOf(
      container.children.filter((c) => !(isTag(c) && hasAnyClass(c, NOTE_CHROME))),
      ctx,
    );
    const number = footnoteNumber(next.el);
    footnotes.push({ id: next.id, ...(number === undefined ? {} : { number }), content });
  }
  return footnotes;
};

const collectStats = (document: Document, ctx: Context): QualityStats => {
  let sections = 0;
  let paragraphs = 0;
  let figures = 0;
  let figuresWithoutImages = 0;
  walkBlocks(contentBlocks(document), (block) => {
    if (block.type === "section") sections++;
    else if (block.type === "paragraph") paragraphs++;
    else if (block.type === "figure") {
      figures++;
      if (block.images.length === 0 && (block.children ?? []).length === 0) {
        figuresWithoutImages++;
      }
    }
  });
  return { ...ctx.counts, sections, paragraphs, figures, figuresWithoutImages };
};
