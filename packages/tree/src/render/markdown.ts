import {
  type Block,
  type Cell,
  type Document,
  type Footnote,
  type Idv,
  type Inline,
  type InlineStyle,
  splitIdv,
} from "@arxivv/schema";
import { resolveAnchor } from "../anchors.ts";
import { inlineToText } from "../inline.ts";
import { absurd, footnoteTargets } from "../walk.ts";

export interface BlockRenderOptions {
  readonly assetBaseUrl: string;
}

export interface MarkdownMetadata {
  readonly title?: string;
  readonly authors?: string;
  readonly date?: string;
  readonly categories?: ReadonlyArray<string>;
  readonly license?: string;
}

export interface RenderMarkdownInput {
  readonly document: Document;
  readonly idv: Idv;
  readonly metadata?: MarkdownMetadata;
  readonly assetBaseUrl: string;
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  thm: "Theorem",
  lem: "Lemma",
  lemma: "Lemma",
  prop: "Proposition",
  cor: "Corollary",
  defn: "Definition",
  def: "Definition",
  conj: "Conjecture",
  rem: "Remark",
  ex: "Example",
  exa: "Example",
  assum: "Assumption",
  obs: "Observation",
  claim: "Claim",
};

export const theoremLabel = (kind: string): string =>
  KIND_LABELS[kind] ?? (kind.length === 0 ? "Theorem" : kind[0]?.toUpperCase() + kind.slice(1));

const STYLE_ORDER: ReadonlyArray<InlineStyle> = [
  "code",
  "sub",
  "sup",
  "strong",
  "emph",
  "smallcaps",
  "underline",
];

const wrapStyle = (style: InlineStyle, text: string): string => {
  switch (style) {
    case "emph":
      return `*${text}*`;
    case "strong":
      return `**${text}**`;
    case "code":
      return text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``;
    case "sub":
      return `<sub>${text}</sub>`;
    case "sup":
      return `<sup>${text}</sup>`;
    case "smallcaps":
    case "underline":
      return text;
    default:
      return absurd(style);
  }
};

const span = (styles: ReadonlyArray<InlineStyle>, inner: string): string => {
  const match = /^(\s*)([\s\S]*?)(\s*)$/u.exec(inner);
  const [, lead = "", core = "", trail = ""] = match ?? [];
  if (core.length === 0) return inner;
  const punctuationOnly = !/[\p{L}\p{N}$]/u.test(core);
  const wrapped = STYLE_ORDER.filter(
    (s) => styles.includes(s) && !(punctuationOnly && (s === "emph" || s === "strong")),
  ).reduce((text, style) => wrapStyle(style, text), core);
  return `${lead}${wrapped}${trail}`;
};

/** Markdown for inline content. */
export const renderInlines = (inlines: ReadonlyArray<Inline>): string => {
  let out = "";
  for (const node of inlines) {
    switch (node.type) {
      case "text":
        out += node.text;
        break;
      case "span":
        out += span(node.style, renderInlines(node.content));
        break;
      case "math":
        out += node.latex.length > 0 ? `$${node.latex}$` : "";
        break;
      case "cite":
        out +=
          node.content.length > 0 ? renderInlines(node.content) : `[${node.targets.join(", ")}]`;
        break;
      case "ref": {
        const text = renderInlines(node.content);
        out += `[${text.length > 0 ? text : node.target}](#${node.target})`;
        break;
      }
      case "link": {
        const text = renderInlines(node.content);
        out +=
          text.length === 0 || text === node.href ? `<${node.href}>` : `[${text}](${node.href})`;
        break;
      }
      case "footnoteRef":
        out += `[^${node.target}]`;
        break;
      case "break":
        out += "\n";
        break;
    }
  }
  return out;
};

const oneLine = (text: string) => text.replace(/\s*\n\s*/gu, " ").trim();

const assetUrl = (base: string, src: string) =>
  base.length === 0 ? src : `${base.replace(/\/+$/u, "")}/${src}`;

const indent = (text: string, prefix: string) =>
  text
    .split("\n")
    .map((line, i) => (i === 0 || line.length === 0 ? line : prefix + line))
    .join("\n");

const captionLine = (label: string, number: string | undefined, caption: ReadonlyArray<Inline>) => {
  const text = oneLine(renderInlines(caption));
  const prefix = number === undefined ? "" : `${label} ${number}`;
  if (prefix.length === 0 && text.length === 0) return "";
  if (prefix.length === 0) return `*${text}*`;
  return text.length === 0 ? `*${prefix}*` : `*${prefix}: ${text}*`;
};

const cellText = (cell: Cell) => oneLine(renderInlines(cell.content)).replaceAll("|", "\\|");

/** Lay cells out on a grid, honouring colspan and rowspan. */
export const tableGrid = (
  rows: ReadonlyArray<ReadonlyArray<Cell>>,
  text: (cell: Cell) => string,
): Array<Array<string>> => {
  const pending: Array<number> = [];
  const grid = rows.map((row) => {
    const out: Array<string> = [];
    let col = 0;
    const skipOccupied = () => {
      while ((pending[col] ?? 0) > 0) {
        pending[col] = (pending[col] ?? 1) - 1;
        out[col] = "";
        col++;
      }
    };
    for (const cell of row) {
      skipOccupied();
      const colspan = cell.colspan ?? 1;
      for (let k = 0; k < colspan; k++) {
        out[col + k] = k === 0 ? text(cell) : "";
        if ((cell.rowspan ?? 1) > 1) pending[col + k] = (cell.rowspan ?? 1) - 1;
      }
      col += colspan;
    }
    for (; col < pending.length; col++) {
      if ((pending[col] ?? 0) > 0) {
        pending[col] = (pending[col] ?? 1) - 1;
        out[col] = "";
      }
    }
    return Array.from(out, (value) => value ?? "");
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  return grid.map((row) => row.concat(Array.from({ length: width - row.length }, () => "")));
};

const gfmRow = (cells: ReadonlyArray<string>) =>
  `|${cells.map((c) => (c.length === 0 ? " " : ` ${c} `)).join("|")}|`;

const gfmTable = (rows: ReadonlyArray<ReadonlyArray<Cell>>): string => {
  const grid = tableGrid(rows, cellText);
  const [head, ...rest] = grid;
  if (head === undefined || head.length === 0) return "";
  return [gfmRow(head), gfmRow(head.map(() => "---")), ...rest.map(gfmRow)].join("\n");
};

const renderBlock = (block: Block, options: BlockRenderOptions): string => {
  switch (block.type) {
    case "section": {
      const number = block.number === undefined ? "" : `${block.number} `;
      const heading = `${"#".repeat(block.level + 1)} ${number}${oneLine(renderInlines(block.title))} {#${block.id}}`;
      return join([heading, renderBlocks(block.children, options)]);
    }
    case "paragraph":
      return renderInlines(block.content);
    case "equation":
      if (block.latex.length === 0) return "";
      return `$$${block.latex}$$${block.number === undefined ? "" : ` (${block.number})`}`;
    case "figure": {
      const alt = oneLine(inlineToText(block.caption)).replace(/[[\]]/gu, "");
      const images = block.images
        .map((img) => `![${img.alt ?? alt}](${assetUrl(options.assetBaseUrl, img.src)})`)
        .join("\n");
      return join([
        images,
        captionLine("Figure", block.number, block.caption),
        renderBlocks(block.children ?? [], options),
      ]);
    }
    case "table":
      return join([captionLine("Table", block.number, block.caption), gfmTable(block.rows)]);
    case "list":
      return block.items
        .map((item, i) => {
          const marker = block.ordered ? `${i + 1}. ` : "- ";
          return marker + indent(renderBlocks(item, options), " ".repeat(marker.length));
        })
        .join("\n");
    case "theorem": {
      const title = block.title === undefined ? "" : oneLine(renderInlines(block.title));
      const head =
        block.kind === "proof"
          ? `*${title.length > 0 ? title : "Proof"}.*`
          : `**${theoremLabel(block.kind)}${block.number === undefined ? "" : ` ${block.number}`}${title.length > 0 ? ` (${title})` : ""}.**`;
      return join([head, renderBlocks(block.children, options)]);
    }
    case "code": {
      const fence = block.text.includes("```") ? "~~~~" : "```";
      return `${fence}${block.language ?? ""}\n${block.text}\n${fence}`;
    }
    case "quote":
      return renderBlocks(block.children, options)
        .split("\n")
        .map((line) => (line.length === 0 ? ">" : `> ${line}`))
        .join("\n");
    case "raw":
      return block.markdown;
    default:
      return absurd(block);
  }
};

const join = (parts: ReadonlyArray<string>) => parts.filter((p) => p.length > 0).join("\n\n");

const tidy = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();

/** Markdown for a sequence of blocks (sections render as `##`-based headings). */
export const renderBlocks = (blocks: ReadonlyArray<Block>, options: BlockRenderOptions): string =>
  tidy(join(blocks.map((b) => renderBlock(b, options))));

const footnoteDefinitions = (notes: ReadonlyArray<Footnote>, options: BlockRenderOptions): string =>
  notes
    .map((note) => `[^${note.id}]: ${indent(renderBlocks(note.content, options), "    ")}`)
    .join("\n");

const referenceList = (document: Document): string =>
  document.bibliography
    .map((ref, i) => {
      const label =
        ref.number !== undefined && !/^\d+$/u.test(ref.number) ? `[${ref.number}] ` : "";
      const body = ref.content.length > 0 ? oneLine(renderInlines(ref.content)) : ref.text;
      return `${i + 1}. ${label}${body}`;
    })
    .join("\n");

const yaml = (value: string) => JSON.stringify(value);

const frontMatter = (input: RenderMarkdownInput): string => {
  const { document, idv, metadata } = input;
  const { id, version } = splitIdv(idv);
  const title = metadata?.title ?? inlineToText(document.title);
  const authors = metadata?.authors ?? document.authors.map((a) => a.name).join(", ");
  const lines = [
    "---",
    `arxiv: ${yaml(id)}`,
    `version: ${version}`,
    `title: ${yaml(title)}`,
    `authors: ${yaml(authors)}`,
  ];
  if (metadata?.date !== undefined) lines.push(`date: ${yaml(metadata.date)}`);
  if (metadata?.categories !== undefined) {
    lines.push(`categories: [${metadata.categories.map(yaml).join(", ")}]`);
  }
  if (metadata?.license !== undefined) lines.push(`license: ${yaml(metadata.license)}`);
  lines.push(`url: ${yaml(`https://arxiv.org/abs/${idv}`)}`, "---");
  return lines.join("\n");
};

/** Full-paper markdown with YAML front matter, references and footnote definitions. */
export const renderMarkdown = (input: RenderMarkdownInput): string => {
  const { document, metadata } = input;
  const options = { assetBaseUrl: input.assetBaseUrl };
  const title = metadata?.title ?? oneLine(renderInlines(document.title));
  const abstract = renderBlocks(document.abstract, options);
  return `${tidy(
    join([
      frontMatter(input),
      title.length > 0 ? `# ${title}` : "",
      abstract.length > 0 ? `## Abstract\n\n${abstract}` : "",
      renderBlocks(document.body, options),
      renderBlocks(document.appendices, options),
      document.bibliography.length > 0 ? `## References\n\n${referenceList(document)}` : "",
      footnoteDefinitions(document.footnotes, options),
    ]),
  )}\n`;
};

/** Markdown for one section subtree (heading included), plus its footnote definitions. */
export const renderSection = (
  document: Document,
  id: string,
  options: BlockRenderOptions,
): string | undefined => {
  const block = resolveAnchor(document, id)?.node;
  if (block === undefined || !("type" in block) || block.type !== "section") return undefined;
  const targets = new Set(footnoteTargets([block]));
  const notes = document.footnotes.filter((note) => targets.has(note.id));
  return `${tidy(join([renderBlocks([block], options), footnoteDefinitions(notes, options)]))}\n`;
};
