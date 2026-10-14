import type { Inline, Reference } from "@arxivv/schema";
import { type Context, generateId } from "./context.ts";
import { inlineToText, normalizeInlines, toInlines } from "./inline.ts";
import { type Element, attr, collapse, findEvery, hasClass, isTag, textOf } from "./parse.ts";

const isBibitem = (el: Element) => hasClass(el, "ltx_bibitem");

export const bibItems = (root: Element): Array<Element> => findEvery(root, isBibitem);

export const bibIds = (items: ReadonlyArray<Element>): Set<string> =>
  new Set(items.flatMap((item) => attr(item, "id") ?? []));

const NEW_ID = String.raw`\d{4}\.\d{4,5}`;
const OLD_ID = String.raw`[a-z-]+(?:\.[A-Z]{2})?\/\d{7}`;
const ARXIV_PATTERNS = [
  new RegExp(String.raw`arXiv[:\s]\s*(${NEW_ID}|${OLD_ID})`, "iu"),
  new RegExp(String.raw`arxiv\.org\/(?:abs|pdf|html)\/(${NEW_ID}|${OLD_ID})`, "iu"),
  new RegExp(String.raw`\babs\/(${NEW_ID})`, "u"),
];
const DOI = /\b(10\.\d{4,9}\/[^\s"<>]+)/u;
const URL = /https?:\/\/[^\s"<>]+/u;
const TRAILING = /[.,;:)\]]+$/u;

export const extractIds = (haystack: string): { arxivId?: string; doi?: string } => {
  const out: { arxivId?: string; doi?: string } = {};
  for (const pattern of ARXIV_PATTERNS) {
    const match = pattern.exec(haystack)?.[1];
    if (match !== undefined) {
      out.arxivId = match;
      break;
    }
  }
  const doi = DOI.exec(haystack)?.[1]?.replace(TRAILING, "");
  if (doi !== undefined && doi.length > 0) out.doi = doi;
  return out;
};

const contentOf = (item: Element, ctx: Context): Array<Inline> => {
  const blocks = item.children.filter((c): c is Element => isTag(c) && hasClass(c, "ltx_bibblock"));
  if (blocks.length === 0) {
    return toInlines(
      item.children.filter((c) => !(isTag(c) && hasClass(c, "ltx_tag"))),
      ctx,
    );
  }
  const parts: Array<Inline> = [];
  for (const block of blocks) {
    const inlines = toInlines(block.children, ctx);
    if (inlines.length === 0) continue;
    if (parts.length > 0) parts.push({ type: "text", text: " " });
    parts.push(...inlines);
  }
  return normalizeInlines(parts);
};

export const reference = (item: Element, ctx: Context): Reference => {
  const id = attr(item, "id") ?? generateId(ctx, "bib.gen");
  const tag = item.children.find((c): c is Element => isTag(c) && hasClass(c, "ltx_tag"));
  const number = tag === undefined ? "" : collapse(textOf(tag)).replace(/^\[(.*)\]$/u, "$1");
  const content = contentOf(item, ctx);
  const text = inlineToText(content).replace(/\s+([,.;:])/gu, "$1");
  const hrefs = findEvery(item, (e) => e.name === "a").flatMap((a) => attr(a, "href") ?? []);
  const ids = extractIds(`${text} ${hrefs.join(" ")}`);
  const url =
    hrefs.find((h) => /^https?:\/\//u.test(h)) ?? URL.exec(text)?.[0]?.replace(TRAILING, "");
  return {
    id,
    ...(number.length > 0 ? { number } : {}),
    text,
    content,
    ...ids,
    ...(url === undefined ? {} : { url }),
  };
};
