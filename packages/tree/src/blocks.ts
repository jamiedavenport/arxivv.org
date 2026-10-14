import type { Block, Cell, Image, Inline } from "@arxivv/schema";
import { type Context, generateId } from "./context.ts";
import { countMath, inlineToText, normalizeInlines, toInlines } from "./inline.ts";
import {
  type ChildNode,
  type Element,
  attr,
  classWithPrefix,
  classes,
  closest,
  collapse,
  elementChildren,
  findEvery,
  findFirst,
  findWithin,
  hasAnyClass,
  hasClass,
  isTag,
  isText,
  tagNumber,
  textOf,
} from "./parse.ts";

export const SECTION_LEVELS: Readonly<Record<string, 1 | 2 | 3 | 4>> = {
  ltx_chapter: 1,
  ltx_section: 1,
  ltx_appendix: 1,
  ltx_subsection: 2,
  ltx_subsubsection: 3,
  ltx_paragraph: 4,
  ltx_subparagraph: 4,
};

const DROP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "button",
  "nav",
  "header",
  "footer",
  "form",
  "svg",
  "link",
  "meta",
  "hr",
]);

const DROP_CLASSES = [
  "ltx_TOC",
  "ltx_pagination",
  "ltx_page_navbar",
  "ltx_page_logo",
  "ltx_page_footer",
  "ltx_page_header",
  "ltx_ERROR",
  "ltx_rule",
  "ltx_authors",
  "ltx_dates",
  "ltx_title_document",
  "ltx_abstract",
  "ltx_bibliography",
  "ltx_picture",
  "ltx_listing_data",
  "ltx_tag",
];

const BLOCK_TAGS = new Set([
  "div",
  "p",
  "table",
  "pre",
  "ul",
  "ol",
  "dl",
  "li",
  "blockquote",
  "figure",
  "figcaption",
  "section",
  "article",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

const BLOCK_CLASSES = ["ltx_para", "ltx_p", "ltx_graphics"];

const KNOWN_BLOCK_CLASSES = [
  ...Object.keys(SECTION_LEVELS),
  "ltx_para",
  "ltx_p",
  "ltx_figure",
  "ltx_float",
  "ltx_table",
  "ltx_tabular",
  "ltx_equation",
  "ltx_equationgroup",
  "ltx_theorem",
  "ltx_proof",
  "ltx_listing",
  "ltx_verbatim",
  "ltx_itemize",
  "ltx_enumerate",
  "ltx_description",
  "ltx_quote",
  "ltx_graphics",
];

const FIGURE_CLASSES = ["ltx_figure", "ltx_float", "ltx_table"];

interface Options {
  readonly paraId?: string | undefined;
  readonly inFigure?: boolean;
}

const isBlockElement = (el: Element): boolean =>
  BLOCK_TAGS.has(el.name) || hasAnyClass(el, BLOCK_CLASSES);

const isGraphic = (el: Element): boolean =>
  hasClass(el, "ltx_graphics") && (el.name === "img" || el.name === "object");

const isFigureish = (el: Element): boolean =>
  hasAnyClass(el, FIGURE_CLASSES) || el.name === "figure";

const isCaption = (el: Element): boolean => hasClass(el, "ltx_caption") || el.name === "figcaption";

const isTitle = (el: Element): boolean => hasClass(el, "ltx_title");

const hasText = (node: ChildNode): boolean => textOf(node).trim().length > 0;

const tagText = (el: Element | undefined): string | undefined => {
  if (el === undefined) return undefined;
  const tag = findFirst(el, (e) => hasClass(e, "ltx_tag"));
  return tag === undefined ? undefined : collapse(textOf(tag));
};

const withNumber = (number: string | undefined): { number?: string } =>
  number === undefined ? {} : { number };

const paragraph = (
  content: ReadonlyArray<Inline>,
  ctx: Context,
  id: string | undefined,
): Array<Block> => {
  if (content.length === 0) return [];
  if (id === undefined || ctx.usedParagraphIds.has(id)) return [{ type: "paragraph", content }];
  ctx.usedParagraphIds.add(id);
  return [{ type: "paragraph", id, content }];
};

/** Convert a sequence of DOM nodes to blocks; runs of inline nodes become paragraphs. */
export const blocksOf = (
  nodes: ReadonlyArray<ChildNode>,
  ctx: Context,
  options: Options = {},
): Array<Block> => {
  const out: Array<Block> = [];
  let run: Array<ChildNode> = [];
  const flush = () => {
    if (run.length === 0) return;
    out.push(...paragraph(toInlines(run, ctx), ctx, options.paraId));
    run = [];
  };
  for (const node of nodes) {
    if (isText(node) || (isTag(node) && !isBlockElement(node))) {
      run.push(node);
      continue;
    }
    if (!isTag(node)) continue;
    flush();
    out.push(...blockOf(node, ctx, options));
  }
  flush();
  return out;
};

export const blockOf = (el: Element, ctx: Context, options: Options = {}): Array<Block> => {
  if (DROP_TAGS.has(el.name)) return [];
  const cls = classes(el);
  if (DROP_CLASSES.some((c) => cls.has(c))) return [];
  if (options.inFigure === true && (isGraphic(el) || isCaption(el))) return [];

  for (const [name, level] of Object.entries(SECTION_LEVELS)) {
    if (cls.has(name)) return [section(el, level, ctx)];
  }
  if (cls.has("ltx_para")) {
    return blocksOf(el.children, ctx, { ...options, paraId: attr(el, "id") });
  }
  if (cls.has("ltx_p"))
    return blocksOf(el.children, ctx, { ...options, paraId: attr(el, "id") ?? options.paraId });
  if (cls.has("ltx_equationgroup")) return equationGroup(el, ctx);
  if (cls.has("ltx_equation")) return [equation(el, attr(el, "id") ?? generateId(ctx, "eq"), ctx)];
  if (cls.has("ltx_table")) return [table(el, ctx)];
  if (cls.has("ltx_figure") || cls.has("ltx_float")) return [figure(el, ctx)];
  if (cls.has("ltx_tabular") && el.name === "table") return bareTable(el, ctx);
  if (cls.has("ltx_theorem") || cls.has("ltx_proof")) return [theorem(el, ctx)];
  if (cls.has("ltx_listing")) return code(listingText(el));
  if (cls.has("ltx_verbatim") || el.name === "pre") return code(verbatimText(el));
  if (cls.has("ltx_itemize") || cls.has("ltx_enumerate") || cls.has("ltx_description")) {
    return list(el, ctx);
  }
  if (el.name === "ul" || el.name === "ol" || el.name === "dl") return list(el, ctx);
  if (cls.has("ltx_quote") || el.name === "blockquote") {
    const children = blocksOf(el.children, ctx);
    return children.length === 0 ? [] : [{ type: "quote", children }];
  }
  if (isGraphic(el)) {
    return [
      {
        type: "figure",
        id: attr(el, "id") ?? generateId(ctx, "fig"),
        caption: [],
        images: [imageOf(el, ctx.idv)],
      },
    ];
  }
  if (findFirst(el, (e) => hasAnyClass(e, KNOWN_BLOCK_CLASSES)) !== undefined) {
    return blocksOf(el.children, ctx, options);
  }
  if (!hasText(el)) return [];
  if (el.name === "p" || el.name === "li") {
    return paragraph(toInlines(el.children, ctx), ctx, attr(el, "id"));
  }
  const markdown = rawMarkdown(el);
  return markdown.length === 0 ? [] : [{ type: "raw", markdown }];
};

// Sections

const titleParts = (el: Element, ctx: Context) => {
  const titleEl = el.children.find((c): c is Element => isTag(c) && isTitle(c));
  const tag = tagText(titleEl);
  const title = titleEl === undefined ? [] : toInlines(titleEl.children, ctx);
  return { titleEl, tag, title };
};

const section = (el: Element, level: 1 | 2 | 3 | 4, ctx: Context): Block => {
  const { titleEl, tag, title } = titleParts(el, ctx);
  const number = tag === undefined ? undefined : tagNumber(tag);
  const children = blocksOf(
    el.children.filter((c) => c !== titleEl),
    ctx,
  );
  return {
    type: "section",
    id: attr(el, "id") ?? generateId(ctx, "sec"),
    level,
    ...withNumber(number),
    title: titleForHeading(title),
    children,
  };
};

const titleForHeading = (title: Array<Inline>): Array<Inline> =>
  normalizeInlines(
    title.map((node) => (node.type === "break" ? { type: "text", text: " " } : node)),
  );

// Equations

const DISPLAYSTYLE = /^\\displaystyle\s*/u;

const rowLatex = (row: Element, ctx: Context): string => {
  const maths = findEvery(row, (e) => e.name === "math");
  return maths
    .map((m) => countMath(ctx, m).replace(DISPLAYSTYLE, ""))
    .filter((p) => p.length > 0)
    .join(" ");
};

const equationFromRows = (rows: ReadonlyArray<Element>, id: string, ctx: Context): Block => {
  const mathCount = rows.reduce((n, r) => n + findEvery(r, (e) => e.name === "math").length, 0);
  if (mathCount === 0) {
    ctx.counts.mathNodes += 1;
    ctx.counts.mathWithoutLatex += 1;
  }
  const latex = rows
    .map((r) => rowLatex(r, ctx))
    .filter((l) => l.length > 0)
    .join(" \\\\ ");
  let number: string | undefined;
  for (const row of rows) {
    const tag = findFirst(row, (e) => hasClass(e, "ltx_tag"));
    if (tag !== undefined) {
      number = tagNumber(textOf(tag));
      break;
    }
  }
  return { type: "equation", id, ...withNumber(number), latex };
};

const equationRows = (el: Element): Array<Element> => {
  if (el.name === "tr") return [el];
  const rows = findEvery(el, (e) => e.name === "tr" && hasClass(e, "ltx_equation"));
  if (rows.length > 0) return rows;
  const anyRows = findEvery(el, (e) => e.name === "tr");
  return anyRows.length > 0 ? anyRows : [el];
};

const equation = (el: Element, id: string, ctx: Context): Block =>
  equationFromRows(equationRows(el), id, ctx);

const equationGroup = (group: Element, ctx: Context): Array<Block> => {
  const groupId = attr(group, "id") ?? generateId(ctx, "eqgroup");
  const units: Array<{ id: string; rows: Array<Element> }> = [];
  equationRows(group).forEach((row, i) => {
    const id =
      attr(row, "id") ??
      closest(row, (e) => attr(e, "id") !== undefined, group)?.attribs["id"] ??
      `${groupId}.${i + 1}`;
    const last = units.at(-1);
    if (last?.id === id) last.rows.push(row);
    else units.push({ id, rows: [row] });
  });
  return units.map((u) => equationFromRows(u.rows, u.id, ctx));
};

// Figures and tables

const captionOf = (el: Element): Element | undefined => findWithin(el, isCaption, isFigureish)[0];

const captionParts = (el: Element, ctx: Context) => {
  const captionEl = captionOf(el);
  const tag = tagText(captionEl);
  const caption = captionEl === undefined ? [] : toInlines(captionEl.children, ctx);
  // Non-figure floats (algorithms, ...) keep their label in the caption instead of a number.
  if (hasClass(el, "ltx_float") && !hasClass(el, "ltx_figure") && tag !== undefined) {
    const label = tag.replace(/[:.]+$/u, "");
    const text: Inline = { type: "text", text: caption.length > 0 ? `${label}: ` : label };
    return { number: undefined, caption: normalizeInlines([text, ...caption]) };
  }
  return { number: tag === undefined ? undefined : tagNumber(tag), caption };
};

const ALT_PLACEHOLDERS = new Set(["refer to caption", "[uncaptioned image]"]);

export const imageOf = (el: Element, idv: string): Image => {
  let src = (el.name === "object" ? attr(el, "data") : attr(el, "src")) ?? "";
  const prefix = `${idv}/`;
  const at = src.indexOf(prefix);
  if (at >= 0) src = src.slice(at + prefix.length);
  else src = src.replace(/^\.?\//u, "");
  const alt = attr(el, "alt");
  return alt === undefined || ALT_PLACEHOLDERS.has(alt.trim().toLowerCase())
    ? { src }
    : { src, alt };
};

const figure = (el: Element, ctx: Context): Block => {
  const id = attr(el, "id") ?? generateId(ctx, "fig");
  const { number, caption } = captionParts(el, ctx);
  const images = findWithin(el, isGraphic, isFigureish).map((g) => imageOf(g, ctx.idv));
  const children = blocksOf(el.children, ctx, { inFigure: true });
  const [only] = children;
  if (images.length === 0 && children.length === 1 && only?.type === "table") {
    return { type: "table", id, ...withNumber(number), caption, rows: only.rows };
  }
  return {
    type: "figure",
    id,
    ...withNumber(number),
    caption,
    images,
    ...(children.length > 0 ? { children } : {}),
  };
};

const cellOf = (el: Element, tabular: Element, ctx: Context): Cell => {
  const header =
    el.name === "th" ||
    hasClass(el, "ltx_th") ||
    closest(el, (e) => e.name === "thead" || hasClass(e, "ltx_thead"), tabular) !== undefined;
  const span = (name: string) => {
    const value = Number.parseInt(el.attribs[name] ?? "", 10);
    return Number.isSafeInteger(value) && value > 1 ? value : undefined;
  };
  const colspan = span("colspan");
  const rowspan = span("rowspan");
  return {
    content: toInlines(el.children, ctx),
    header,
    ...(colspan === undefined ? {} : { colspan }),
    ...(rowspan === undefined ? {} : { rowspan }),
  };
};

const isTabular = (el: Element) => hasClass(el, "ltx_tabular") || el.name === "table";

const rowsOf = (tabular: Element, ctx: Context): Array<Array<Cell>> =>
  findWithin(tabular, (e) => e.name === "tr", isTabular)
    .map((tr) =>
      elementChildren(tr)
        .filter((c) => c.name === "td" || c.name === "th")
        .map((c) => cellOf(c, tabular, ctx)),
    )
    .filter((row) => row.length > 0);

const bareTable = (el: Element, ctx: Context): Array<Block> => {
  const rows = rowsOf(el, ctx);
  if (rows.every((row) => row.every((cell) => cell.content.length === 0))) return [];
  return [{ type: "table", id: attr(el, "id") ?? generateId(ctx, "tab"), caption: [], rows }];
};

const table = (el: Element, ctx: Context): Block => {
  const id = attr(el, "id") ?? generateId(ctx, "tab");
  const { number, caption } = captionParts(el, ctx);
  const tabulars = findWithin(
    el,
    (e) => hasClass(e, "ltx_tabular"),
    (e) => isTabular(e),
  );
  let rows = tabulars.flatMap((t) => rowsOf(t, ctx));
  if (tabulars.length === 0) {
    const content = toInlines(
      el.children.filter((c) => !(isTag(c) && isCaption(c))),
      ctx,
    );
    rows = content.length > 0 ? [[{ content, header: false }]] : [];
  }
  return { type: "table", id, ...withNumber(number), caption, rows };
};

// Theorems

const EDGE_PUNCT = /^[\s.:]+|[\s.:]+$/gu;

const trimTitle = (title: Array<Inline>): Array<Inline> => {
  const out = [...title];
  const first = out[0];
  if (first?.type === "text") out[0] = { type: "text", text: first.text.replace(/^[\s.:(]+/u, "") };
  const lastIndex = out.length - 1;
  const last = out[lastIndex];
  if (last?.type === "text") {
    out[lastIndex] = { type: "text", text: last.text.replace(/[\s.:)]+$/u, "") };
  }
  return normalizeInlines(out);
};

const theoremNumber = (tag: string | undefined): string | undefined => {
  if (tag === undefined) return undefined;
  const parts = collapse(tag)
    .replace(/[:.]+$/u, "")
    .split(" ");
  if (parts.length < 2 && !/\d/u.test(parts[0] ?? "")) return undefined;
  return tagNumber(tag);
};

const theorem = (el: Element, ctx: Context): Block => {
  const kind = hasClass(el, "ltx_proof")
    ? "proof"
    : (classWithPrefix(el, "ltx_theorem_")?.slice("ltx_theorem_".length) ?? "theorem");
  const { titleEl, tag, title } = titleParts(el, ctx);
  const trimmed = trimTitle(title);
  const plain = inlineToText(trimmed).replace(EDGE_PUNCT, "").toLowerCase();
  const keepTitle = plain.length > 0 && plain !== kind && plain !== "proof";
  return {
    type: "theorem",
    id: attr(el, "id") ?? generateId(ctx, "thm"),
    kind,
    ...withNumber(theoremNumber(tag)),
    ...(keepTitle ? { title: trimmed } : {}),
    children: blocksOf(
      el.children.filter((c) => c !== titleEl),
      ctx,
    ),
  };
};

// Code

const code = (text: string): Array<Block> =>
  text.trim().length === 0 ? [] : [{ type: "code", text }];

const codeInline = (node: ChildNode): string => {
  if (isText(node)) return node.data.replace(/[ \t\r\n\f]+/gu, " ");
  if (!isTag(node)) return "";
  if (node.name === "math") return node.attribs["alttext"] ?? "";
  if (node.name === "br") return "\n";
  if (hasAnyClass(node, ["ltx_tag", "ltx_tag_listingline", "ltx_ERROR"])) return "";
  return node.children.map(codeInline).join("");
};

const listingText = (el: Element): string => {
  const lines = findEvery(el, (e) => hasClass(e, "ltx_listingline"));
  if (lines.length === 0) return verbatimText(el);
  return lines
    .map((line) => codeInline(line).replace(/^ +/u, "").replaceAll(" ", " ").trimEnd())
    .join("\n")
    .replace(/^\n+|\s+$/gu, "");
};

const verbatimText = (el: Element): string =>
  textOf(el, (e) => hasAnyClass(e, ["ltx_listing_data", "ltx_tag_listingline"]))
    .replaceAll(" ", " ")
    .replace(/^\n+|\s+$/gu, "");

// Lists

const isItem = (el: Element) => el.name === "li" || hasClass(el, "ltx_item");

const itemBlocks = (el: Element, ctx: Context): Array<Block> =>
  blocksOf(
    el.children.filter((c) => !(isTag(c) && hasClass(c, "ltx_tag"))),
    ctx,
  );

const list = (el: Element, ctx: Context): Array<Block> => {
  const ordered = el.name === "ol" || hasClass(el, "ltx_enumerate");
  const items: Array<Array<Block>> = [];
  const children = elementChildren(el);
  if (el.name === "dl" || hasClass(el, "ltx_description")) {
    for (const child of children) {
      if (child.name === "dt") {
        const tag = findFirst(child, (e) => hasClass(e, "ltx_tag")) ?? child;
        const term = toInlines(tag.children, ctx);
        items.push(
          term.length > 0
            ? [{ type: "paragraph", content: [{ type: "span", style: ["strong"], content: term }] }]
            : [],
        );
      } else if (child.name === "dd") {
        const blocks = itemBlocks(child, ctx);
        const last = items.at(-1);
        if (last === undefined) items.push(blocks);
        else last.push(...blocks);
      } else if (isItem(child)) items.push(itemBlocks(child, ctx));
    }
  } else {
    for (const child of children) if (isItem(child)) items.push(itemBlocks(child, ctx));
  }
  const nonEmpty = items.filter((item) => item.length > 0);
  return nonEmpty.length === 0 ? [] : [{ type: "list", ordered, items: nonEmpty }];
};

// Raw fallback: best-effort markdown

const HEADINGS: Readonly<Record<string, number>> = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };

const rawNode = (node: ChildNode): string => {
  if (isText(node)) return node.data.replace(/\s+/gu, " ");
  if (!isTag(node)) return "";
  if (DROP_TAGS.has(node.name) || hasAnyClass(node, ["ltx_ERROR", "ltx_rule"])) return "";
  if (node.name === "math") return `$${collapse(node.attribs["alttext"] ?? "")}$`;
  if (node.name === "br") return "\n";
  const inner = node.children.map(rawNode).join("");
  const level = HEADINGS[node.name];
  if (level !== undefined) return `\n\n${"#".repeat(level)} ${collapse(inner)}\n\n`;
  const trimmed = inner.trim();
  if (trimmed.length === 0) return inner;
  switch (node.name) {
    case "strong":
    case "b":
      return `**${trimmed}**`;
    case "em":
    case "i":
      return `*${trimmed}*`;
    case "code":
    case "tt":
      return `\`${trimmed}\``;
    case "a": {
      const href = attr(node, "href");
      return href === undefined ? inner : `[${trimmed}](${href})`;
    }
    case "li":
      return `\n- ${trimmed}\n`;
    case "td":
    case "th":
      return `${trimmed} `;
    default:
      return BLOCK_TAGS.has(node.name) || node.name === "tr" ? `\n\n${trimmed}\n\n` : inner;
  }
};

export const rawMarkdown = (el: Element): string =>
  rawNode(el)
    .split("\n")
    .map((line) => line.replace(/ {2,}/gu, " ").trim())
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
