import type { Block, Document, Inline } from "@arxivv/schema";
import { absurd } from "../walk.ts";
import { tableGrid, theoremLabel } from "./markdown.ts";

type FootnoteNumbers = ReadonlyMap<string, string>;

const plainInlines = (inlines: ReadonlyArray<Inline>, notes: FootnoteNumbers): string => {
  let out = "";
  for (const node of inlines) {
    switch (node.type) {
      case "text":
        out += node.text;
        break;
      case "span":
        out += plainInlines(node.content, notes);
        break;
      case "math":
        out += node.latex;
        break;
      case "cite":
        out +=
          node.content.length > 0
            ? plainInlines(node.content, notes)
            : `[${node.targets.join(", ")}]`;
        break;
      case "ref": {
        const text = plainInlines(node.content, notes);
        out += text.length > 0 ? text : node.target;
        break;
      }
      case "link": {
        const text = plainInlines(node.content, notes);
        out += text.length === 0 || text === node.href ? node.href : `${text} (${node.href})`;
        break;
      }
      case "footnoteRef":
        out += `[footnote ${notes.get(node.target) ?? node.target}]`;
        break;
      case "break":
        out += "\n";
        break;
    }
  }
  return out;
};

const oneLine = (text: string) => text.replace(/\s*\n\s*/gu, " ").trim();

const join = (parts: ReadonlyArray<string>) => parts.filter((p) => p.length > 0).join("\n\n");

const stripMarkdown = (markdown: string) =>
  markdown
    .replace(/^#+\s*/gmu, "")
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/\*([^*]+)\*/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/\[([^\]]*)\]\(([^)]*)\)/gu, "$1")
    .replace(/\$([^$]+)\$/gu, "$1");

const caption = (label: string, number: string | undefined, text: string) => {
  const prefix = number === undefined ? "" : `${label} ${number}`;
  if (prefix.length === 0) return text;
  return text.length === 0 ? prefix : `${prefix}: ${text}`;
};

const textBlock = (block: Block, notes: FootnoteNumbers): string => {
  const inline = (inlines: ReadonlyArray<Inline>) => plainInlines(inlines, notes);
  switch (block.type) {
    case "section": {
      const number = block.number === undefined ? "" : `${block.number} `;
      return join([`${number}${oneLine(inline(block.title))}`, textBlocks(block.children, notes)]);
    }
    case "paragraph":
      return inline(block.content);
    case "equation":
      return block.number === undefined ? block.latex : `${block.latex} (${block.number})`;
    case "figure":
      return join([
        caption("Figure", block.number, oneLine(inline(block.caption))),
        textBlocks(block.children ?? [], notes),
      ]);
    case "table":
      return join([
        caption("Table", block.number, oneLine(inline(block.caption))),
        tableGrid(block.rows, (cell) => oneLine(inline(cell.content)))
          .map((row) => row.join("\t").trimEnd())
          .join("\n"),
      ]);
    case "list":
      return block.items
        .map((item, i) => `${block.ordered ? `${i + 1}.` : "-"} ${textBlocks(item, notes)}`)
        .join("\n");
    case "theorem": {
      const title = block.title === undefined ? "" : oneLine(inline(block.title));
      const head =
        block.kind === "proof"
          ? `${title.length > 0 ? title : "Proof"}.`
          : `${theoremLabel(block.kind)}${block.number === undefined ? "" : ` ${block.number}`}${title.length > 0 ? ` (${title})` : ""}.`;
      return join([head, textBlocks(block.children, notes)]);
    }
    case "code":
      return block.text;
    case "quote":
      return textBlocks(block.children, notes);
    case "raw":
      return stripMarkdown(block.markdown);
    default:
      return absurd(block);
  }
};

const textBlocks = (blocks: ReadonlyArray<Block>, notes: FootnoteNumbers): string =>
  join(blocks.map((b) => textBlock(b, notes)));

/** Plain text of the whole paper: no markdown markup, math kept as LaTeX. */
export const renderText = (document: Document): string => {
  const notes = new Map(document.footnotes.map((n, i) => [n.id, n.number ?? String(i + 1)]));
  const authors = document.authors.map((a) => a.name).join(", ");
  const references = document.bibliography
    .map((ref, i) => `[${ref.number ?? i + 1}] ${ref.text}`)
    .join("\n");
  const footnotes = document.footnotes
    .map((note) => `[${notes.get(note.id)}] ${oneLine(textBlocks(note.content, notes))}`)
    .join("\n");
  const abstract = textBlocks(document.abstract, notes);
  return `${join([
    oneLine(plainInlines(document.title, notes)),
    authors,
    abstract.length > 0 ? `Abstract\n\n${abstract}` : "",
    textBlocks(document.body, notes),
    textBlocks(document.appendices, notes),
    references.length > 0 ? `References\n\n${references}` : "",
    footnotes.length > 0 ? `Footnotes\n\n${footnotes}` : "",
  ])
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim()}\n`;
};
