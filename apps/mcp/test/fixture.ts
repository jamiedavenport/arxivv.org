const IDV = "1706.03762v7";

const attention =
  "An attention function maps a query and a set of key-value pairs to an output. We call our particular attention Scaled Dot-Product Attention.";

export const paper = {
  schema: 1,
  id: "1706.03762",
  version: 7,
  latestVersion: 7,
  idv: IDV,
  urls: {
    arxiv: {
      abs: "https://arxiv.org/abs/1706.03762v7",
      pdf: "https://arxiv.org/pdf/1706.03762v7",
      html: "https://arxiv.org/html/1706.03762v7",
    },
    arxivv: {
      json: `https://arxivv.org/${IDV}.json`,
      md: `https://arxivv.org/${IDV}.md`,
      txt: `https://arxivv.org/${IDV}.txt`,
      outline: `https://arxivv.org/${IDV}/outline.json`,
    },
  },
  metadata: {
    title: "Attention Is All You Need",
    authors: "Ashish Vaswani, Noam Shazeer",
    abstract: "We propose the Transformer.",
    categories: ["cs.CL", "cs.LG"],
    primaryCategory: "cs.CL",
    versions: [{ version: 7, submittedAt: "2023-08-02T00:00:00Z" }],
  },
  build: {
    source: "arxiv-html",
    builder: "0.0.0",
    builtAt: "2026-10-14T00:00:00Z",
    quality: {
      score: 1,
      stats: {
        errors: 0,
        sections: 3,
        paragraphs: 3,
        mathNodes: 1,
        mathWithoutLatex: 0,
        cites: 1,
        unresolvedCites: 0,
        figures: 1,
        figuresWithoutImages: 0,
      },
    },
  },
  tokens: { approx: 120, method: "chars/4" },
  content: {
    title: [{ type: "text", text: "Attention Is All You Need" }],
    authors: [{ name: "Ashish Vaswani" }, { name: "Noam Shazeer" }],
    abstract: [
      { type: "paragraph", content: [{ type: "text", text: "We propose the Transformer." }] },
    ],
    body: [
      {
        type: "section",
        id: "S1",
        level: 1,
        number: "1",
        title: [{ type: "text", text: "Introduction" }],
        children: [
          {
            type: "paragraph",
            id: "S1.p1",
            content: [
              { type: "text", text: "Recurrent neural networks have been firmly established " },
              { type: "cite", targets: ["bib.bib1"], content: [{ type: "text", text: "[1]" }] },
              { type: "text", text: "." },
            ],
          },
          {
            type: "paragraph",
            id: "S1.p2",
            content: [
              { type: "text", text: "The Transformer relies entirely on attention, see " },
              { type: "ref", target: "S2.F1", content: [{ type: "text", text: "Figure 1" }] },
              { type: "text", text: "." },
            ],
          },
        ],
      },
      {
        type: "section",
        id: "S2",
        level: 1,
        number: "2",
        title: [{ type: "text", text: "Model Architecture" }],
        children: [
          {
            type: "section",
            id: "S2.SS1",
            level: 2,
            number: "2.1",
            title: [{ type: "text", text: "Attention" }],
            children: [
              { type: "paragraph", id: "S2.SS1.p1", content: [{ type: "text", text: attention }] },
              {
                type: "equation",
                id: "S2.E1",
                number: "1",
                latex: String.raw`\mathrm{Attention}(Q,K,V)=\mathrm{softmax}(\frac{QK^T}{\sqrt{d_k}})V`,
              },
              {
                type: "figure",
                id: "S2.F1",
                number: "1",
                caption: [{ type: "text", text: "The Transformer - model architecture." }],
                images: [{ src: "Figures/ModalNet-21.png" }],
              },
            ],
          },
        ],
      },
    ],
    appendices: [],
    bibliography: [
      {
        id: "bib.bib1",
        number: "1",
        text: "Dzmitry Bahdanau, Kyunghyun Cho, Yoshua Bengio. Neural machine translation by jointly learning to align and translate. arXiv:1409.0473, 2014.",
        content: [{ type: "text", text: "Dzmitry Bahdanau, Kyunghyun Cho, Yoshua Bengio." }],
        arxivId: "1409.0473",
      },
    ],
    footnotes: [],
  },
  inferred: { status: "pending", queuedAt: "2026-10-14T00:00:00Z" },
};

export const outline = {
  schema: 1,
  id: "1706.03762",
  version: 7,
  idv: IDV,
  title: "Attention Is All You Need",
  authors: ["Ashish Vaswani", "Noam Shazeer"],
  primaryCategory: "cs.CL",
  submittedAt: "2023-08-02T00:00:00Z",
  inferred: { status: "pending" },
  tokens: { approx: 120, method: "chars/4" },
  abstract: "We propose the Transformer.",
  sections: [
    { id: "S1", alias: "S1", number: "1", title: "Introduction", tokens: 40, children: [] },
    {
      id: "S2",
      alias: "S2",
      number: "2",
      title: "Model Architecture",
      tokens: 80,
      children: [
        {
          id: "S2.SS1",
          alias: "S2.1",
          number: "2.1",
          title: "Attention",
          tokens: 75,
          children: [],
        },
      ],
    },
  ],
  figures: [{ id: "S2.F1", number: "1", caption: "The Transformer - model architecture." }],
  tables: [],
  equations: 1,
  references: 1,
};

export const references = { schema: 1, idv: IDV, references: paper.content.bibliography };

export const figures = {
  schema: 1,
  idv: IDV,
  figures: [
    {
      id: "S2.F1",
      number: "1",
      caption: "The Transformer - model architecture.",
      images: [{ url: `https://arxivv.org/${IDV}/assets/Figures/ModalNet-21.png` }],
      referencedBy: ["S1.p2"],
    },
  ],
  tables: [],
};

const introduction = `## 1 Introduction {#S1}\n\nRecurrent neural networks have been firmly established [1].\n\nThe Transformer relies entirely on attention, see [Figure 1](#S2.F1).\n`;
const attentionSection = `### 2.1 Attention {#S2.SS1}\n\n${attention}\n\n${"Scaled dot-product attention is fast. ".repeat(20)}\n`;

export const sections: Record<string, string> = {
  S1: introduction,
  introduction,
  "S2.SS1": attentionSection,
  "S2.1": attentionSection,
};

const json = (body: unknown, status = 200, type = "application/json") =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": type } });

const notFound = (path: string) =>
  json(
    {
      type: "https://arxivv.org/errors/not-found",
      title: "Not Found",
      status: 404,
      code: "not-found",
      detail: `Paper or anchor not found: ${path}`,
    },
    404,
    "application/problem+json",
  );

/** Stand-in for the edge Worker behind the `EDGE` service binding. */
export const LIMITED_IP = "203.0.113.9";

export const fakeEdge = (request: Request): Response => {
  const url = new URL(request.url);
  const ip = request.headers.get("X-Arxivv-Client-Ip");
  if (ip === LIMITED_IP) {
    return json(
      {
        type: "https://arxivv.org/errors/rate-limited",
        title: "Too Many Requests",
        status: 429,
        code: "rate-limited",
        detail: `Too many requests from ${ip}`,
      },
      429,
      "application/problem+json",
    );
  }
  if (url.pathname === "/papers.json") {
    const cursor = url.searchParams.get("cursor");
    return json({
      schema: 1,
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      coverage: { from: "2026-07-24" },
      papers: [
        {
          id: cursor === null ? "2609.00002" : "2609.00001",
          version: 1,
          submittedAt: "2026-09-02T09:00:00.000Z",
          updatedAt: "2026-09-02T09:00:00.000Z",
          title: "A paper",
          authors: "Ada Lovelace",
          abstract: "An abstract.",
          categories: ["cs.CL"],
          primaryCategory: "cs.CL",
          withdrawn: false,
        },
      ],
      ...(cursor === null
        ? {
            next: `/papers.json?${url.searchParams.toString()}&cursor=2026-09-02T09%3A00%3A00.000Z_2609.00002`,
          }
        : {}),
    });
  }
  const rest = /^\/1706\.03762(?:v7)?(?<rest>\/.*|\.json)$/u.exec(url.pathname)?.groups?.["rest"];
  const wait = url.searchParams.get("wait");
  const documents: Record<string, unknown> = {
    ".json": paper,
    "/outline.json":
      wait === null
        ? outline
        : { ...outline, inferred: { status: "ready", tldr: `waited ${wait}s` } },
    "/references.json": references,
    "/figures.json": figures,
  };
  const document = rest === undefined ? undefined : documents[rest];
  if (document !== undefined) return json(document);
  const anchor = /^\/sections\/(?<anchor>.+)\.md$/u.exec(rest ?? "")?.groups?.["anchor"];
  const section = anchor === undefined ? undefined : sections[decodeURIComponent(anchor)];
  return section === undefined
    ? notFound(url.pathname)
    : new Response(section, {
        headers: { "Content-Type": "text/markdown; charset=utf-8", "X-Arxivv-Version": "7" },
      });
};
