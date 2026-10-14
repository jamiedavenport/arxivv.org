import type { Inline, InlineStyle } from "@arxivv/schema";
import type { Context } from "./context.ts";
import {
  type ChildNode,
  type Element,
  attr,
  classes,
  collapse,
  findEvery,
  fragment,
  hasClass,
  isTag,
  isText,
} from "./parse.ts";

const SKIP_TAGS = new Set(["script", "style", "noscript", "button", "svg", "img", "object"]);
const SKIP_CLASSES = ["ltx_ERROR", "ltx_rule", "ltx_tag_listingline", "ltx_listing_data"];

const STYLE_TAGS: Record<string, InlineStyle> = {
  em: "emph",
  i: "emph",
  strong: "strong",
  b: "strong",
  code: "code",
  tt: "code",
  kbd: "code",
  sub: "sub",
  sup: "sup",
  u: "underline",
};

const STYLE_CLASSES: ReadonlyArray<readonly [string, InlineStyle]> = [
  ["ltx_emph", "emph"],
  ["ltx_font_italic", "emph"],
  ["ltx_font_bold", "strong"],
  ["ltx_font_typewriter", "code"],
  ["ltx_font_smallcaps", "smallcaps"],
  ["ltx_ulem_uline", "underline"],
  ["ltx_framed_underline", "underline"],
];

const stylesOf = (el: Element): Array<InlineStyle> => {
  const out: Array<InlineStyle> = [];
  const tagStyle = STYLE_TAGS[el.name];
  if (tagStyle !== undefined) out.push(tagStyle);
  const cls = classes(el);
  for (const [name, style] of STYLE_CLASSES) {
    if (cls.has(name) && !out.includes(style)) out.push(style);
  }
  return out;
};

export const mathLatex = (el: Element): string | undefined => {
  const alt = el.attribs["alttext"];
  if (alt !== undefined && alt.trim().length > 0) return collapse(alt);
  const annotation = findEvery(
    el,
    (a) => a.name === "annotation" && a.attribs["encoding"] === "application/x-tex",
  )[0];
  if (annotation === undefined) return undefined;
  const text = collapse(annotation.children.map((c) => (isText(c) ? c.data : "")).join(""));
  return text.length > 0 ? text : undefined;
};

export const countMath = (ctx: Context, el: Element): string => {
  ctx.counts.mathNodes += 1;
  const latex = mathLatex(el);
  if (latex === undefined) {
    ctx.counts.mathWithoutLatex += 1;
    return "";
  }
  return latex;
};

const isFootnote = (el: Element) => hasClass(el, "ltx_note") && hasClass(el, "ltx_role_footnote");

export const footnoteNumber = (note: Element): string | undefined => {
  const mark = note.children.find((c) => hasClass(c, "ltx_note_mark"));
  const text = mark === undefined ? "" : collapse(textContent(mark));
  return text.length > 0 ? text : undefined;
};

const textContent = (node: ChildNode): string => {
  if (isText(node)) return node.data;
  if (!isTag(node)) return "";
  return node.children.map(textContent).join("");
};

const registerFootnote = (ctx: Context, note: Element): string => {
  const id = attr(note, "id") ?? `footnote-${ctx.footnotes.length + ctx.pendingNotes.length + 1}`;
  if (!ctx.footnoteIds.has(id)) {
    ctx.footnoteIds.add(id);
    ctx.pendingNotes.push({ id, el: note });
  }
  return id;
};

interface Mode {
  readonly inCite: boolean;
}

const convertNode = (node: ChildNode, ctx: Context, mode: Mode, out: Array<Inline>): void => {
  if (isText(node)) {
    if (node.data.length > 0) out.push({ type: "text", text: node.data });
    return;
  }
  if (!isTag(node)) return;
  const el = node;
  if (SKIP_TAGS.has(el.name)) return;
  const cls = classes(el);
  if (SKIP_CLASSES.some((c) => cls.has(c))) return;
  if (cls.has("ltx_tag") && !cls.has("ltx_tag_ref")) return;
  if (el.name === "math") {
    const latex = countMath(ctx, el);
    const id = attr(el, "id");
    out.push(id === undefined ? { type: "math", latex } : { type: "math", id, latex });
    return;
  }
  if (el.name === "br") {
    out.push({ type: "break" });
    return;
  }
  if (cls.has("ltx_note")) {
    if (isFootnote(el)) out.push({ type: "footnoteRef", target: registerFootnote(ctx, el) });
    return;
  }
  if (cls.has("ltx_cite") || el.name === "cite") {
    out.push(citeInline(el, ctx));
    return;
  }
  if (el.name === "a") {
    const content = convertChildren(el.children, ctx, mode);
    const href = attr(el, "href");
    if (mode.inCite || href === undefined) {
      out.push(...content);
      return;
    }
    if (href.startsWith("#")) {
      const target = fragment(href);
      if (target !== undefined) {
        out.push({ type: "ref", target, content });
        return;
      }
    }
    out.push({ type: "link", href, content });
    return;
  }
  if (el.name === "td" || el.name === "th" || el.name === "tr") {
    out.push(...convertChildren(el.children, ctx, mode), { type: "text", text: " " });
    return;
  }
  const content = convertChildren(el.children, ctx, mode);
  const style = stylesOf(el);
  if (style.length > 0) out.push({ type: "span", style, content });
  else out.push(...content);
};

const convertChildren = (
  nodes: ReadonlyArray<ChildNode>,
  ctx: Context,
  mode: Mode,
): Array<Inline> => {
  const out: Array<Inline> = [];
  for (const node of nodes) convertNode(node, ctx, mode, out);
  return out;
};

const citeInline = (el: Element, ctx: Context): Inline => {
  const targets: Array<string> = [];
  for (const a of findEvery(el, (e) => e.name === "a")) {
    const target = fragment(a.attribs["href"]);
    if (target?.startsWith("bib.") === true && !targets.includes(target)) targets.push(target);
  }
  ctx.counts.cites += 1;
  if (!targets.some((t) => ctx.bibIds.has(t))) ctx.counts.unresolvedCites += 1;
  return {
    type: "cite",
    targets,
    content: normalizeInlines(convertChildren(el.children, ctx, { inCite: true })),
  };
};

/** Convert DOM nodes to normalised inline content. */
export const toInlines = (nodes: ReadonlyArray<ChildNode>, ctx: Context): Array<Inline> =>
  normalizeInlines(convertChildren(nodes, ctx, { inCite: false }));

// Whitespace normalisation: collapse runs, no double spaces across node boundaries,
// trim at block edges and around breaks, drop empty nodes.

interface Cursor {
  space: boolean;
}

const forward = (list: ReadonlyArray<Inline>, cursor: Cursor): Array<Inline> => {
  const out: Array<Inline> = [];
  for (const node of list) {
    switch (node.type) {
      case "text": {
        let text = node.text.replace(/\s+/gu, " ");
        if (cursor.space && text.startsWith(" ")) text = text.slice(1);
        if (text.length === 0) break;
        cursor.space = text.endsWith(" ");
        const last = out.at(-1);
        if (last?.type === "text") out[out.length - 1] = { type: "text", text: last.text + text };
        else out.push({ type: "text", text });
        break;
      }
      case "span":
      case "cite":
      case "ref":
      case "link": {
        const content = forward(node.content, cursor);
        out.push({ ...node, content });
        break;
      }
      case "break":
        cursor.space = true;
        out.push(node);
        break;
      case "math":
      case "footnoteRef":
        cursor.space = false;
        out.push(node);
        break;
    }
  }
  return out;
};

const backward = (list: ReadonlyArray<Inline>, cursor: Cursor): Array<Inline> => {
  const out: Array<Inline> = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const node = list[i];
    if (node === undefined) continue;
    switch (node.type) {
      case "text": {
        const text = cursor.space ? node.text.replace(/ $/u, "") : node.text;
        if (text.length === 0) break;
        cursor.space = false;
        out.push({ type: "text", text });
        break;
      }
      case "span":
      case "cite":
      case "ref":
      case "link": {
        const content = backward(node.content, cursor);
        if (content.length === 0 && node.type === "span") break;
        out.push({ ...node, content });
        break;
      }
      case "break":
        cursor.space = true;
        out.push(node);
        break;
      case "math":
      case "footnoteRef":
        cursor.space = false;
        out.push(node);
        break;
    }
  }
  return out.toReversed();
};

const dropEdgeBreaks = (list: Array<Inline>): Array<Inline> => {
  let start = 0;
  let end = list.length;
  while (start < end && list[start]?.type === "break") start++;
  while (end > start && list[end - 1]?.type === "break") end--;
  return list.slice(start, end);
};

export const normalizeInlines = (list: ReadonlyArray<Inline>): Array<Inline> =>
  dropEdgeBreaks(backward(forward(list, { space: true }), { space: true }));

/** Plain text of inline content (math as LaTeX). */
export const inlineToText = (list: ReadonlyArray<Inline>): string => collapse(plain(list));

const plain = (list: ReadonlyArray<Inline>): string => {
  let out = "";
  for (const node of list) {
    switch (node.type) {
      case "text":
        out += node.text;
        break;
      case "span":
        out += plain(node.content);
        break;
      case "math":
        out += node.latex;
        break;
      case "cite":
        out += node.content.length > 0 ? plain(node.content) : `[${node.targets.join(", ")}]`;
        break;
      case "ref":
        out += node.content.length > 0 ? plain(node.content) : node.target;
        break;
      case "link":
        out += node.content.length > 0 ? plain(node.content) : node.href;
        break;
      case "footnoteRef":
        break;
      case "break":
        out += " ";
        break;
    }
  }
  return out;
};
