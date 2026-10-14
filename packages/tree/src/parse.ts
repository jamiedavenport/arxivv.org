import { type AnyNode, type ChildNode, type Element, isTag, isText } from "domhandler";
import { findAll, findOne } from "domutils";
import { parseDocument } from "htmlparser2";

export type { AnyNode, ChildNode, Element };
export { isTag, isText };

export const parseHtml = (html: string) => parseDocument(html);

const classCache = new WeakMap<Element, ReadonlySet<string>>();

export const classes = (el: Element): ReadonlySet<string> => {
  let set = classCache.get(el);
  if (set === undefined) {
    set = new Set((el.attribs["class"] ?? "").split(/\s+/u).filter((c) => c.length > 0));
    classCache.set(el, set);
  }
  return set;
};

export const hasClass = (node: AnyNode, name: string): boolean =>
  isTag(node) && classes(node).has(name);

export const hasAnyClass = (node: AnyNode, names: ReadonlyArray<string>): boolean =>
  isTag(node) && names.some((name) => classes(node).has(name));

export const classWithPrefix = (el: Element, prefix: string): string | undefined => {
  for (const c of classes(el)) if (c.startsWith(prefix) && c.length > prefix.length) return c;
  return undefined;
};

export const attr = (el: Element, name: string): string | undefined => {
  const value = el.attribs[name];
  return value === undefined || value.length === 0 ? undefined : value;
};

export const elementChildren = (el: Element): Array<Element> => el.children.filter(isTag);

export const childrenOf = (node: AnyNode): ReadonlyArray<ChildNode> =>
  "children" in node ? node.children : [];

export const findFirst = (root: AnyNode, test: (el: Element) => boolean): Element | undefined =>
  findOne(test, [...childrenOf(root)], true) ?? undefined;

export const findEvery = (root: AnyNode, test: (el: Element) => boolean): Array<Element> =>
  findAll(test, [...childrenOf(root)]);

/** Descendants matching `test`, not descending into elements matching `stop` (below `root`). */
export const findWithin = (
  root: Element,
  test: (el: Element) => boolean,
  stop: (el: Element) => boolean,
): Array<Element> => {
  const out: Array<Element> = [];
  const visit = (el: Element) => {
    for (const child of el.children) {
      if (!isTag(child)) continue;
      if (test(child)) out.push(child);
      else if (!stop(child)) visit(child);
    }
  };
  visit(root);
  return out;
};

export const closest = (
  node: AnyNode,
  test: (el: Element) => boolean,
  until?: Element,
): Element | undefined => {
  let current = node.parent;
  while (current !== null && current !== until) {
    if (isTag(current) && test(current)) return current;
    current = current.parent;
  }
  return undefined;
};

export const textOf = (node: AnyNode, skip?: (el: Element) => boolean): string => {
  if (isText(node)) return node.data;
  if (!isTag(node) && !("children" in node)) return "";
  if (isTag(node)) {
    if (skip?.(node)) return "";
    if (node.name === "math") return node.attribs["alttext"] ?? "";
  }
  let out = "";
  for (const child of childrenOf(node)) out += textOf(child, skip);
  return out;
};

export const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

export const fragment = (href: string | undefined): string | undefined => {
  if (href === undefined) return undefined;
  const at = href.indexOf("#");
  if (at < 0) return undefined;
  const id = href.slice(at + 1);
  if (id.length === 0) return undefined;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
};

/** `Figure 1:` → `1`, `(27)` → `27`, `Appendix A` → `A`, `3.2` → `3.2`. */
export const tagNumber = (raw: string): string | undefined => {
  let text = collapse(raw).replace(/[:.]+$/u, "");
  text = text.replace(/^\((.*)\)$/u, "$1").replace(/^\[(.*)\]$/u, "$1");
  const parts = text.split(" ");
  const last = parts.at(-1)?.trim() ?? "";
  return last.length > 0 ? last : undefined;
};
