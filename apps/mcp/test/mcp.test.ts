import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { figures, LIMITED_IP, outline, paper, sections } from "./fixture.ts";

const PROTOCOL = "2026-07-28";
let nextId = 1;

interface ToolResult {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text: string }>;
  readonly isError?: boolean;
}

const rpc = async (
  method: string,
  params: Record<string, unknown>,
  name?: string,
  headers: Record<string, string> = {},
) => {
  const response = await exports.default.fetch("https://mcp.arxivv.org/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
      "Mcp-Method": method,
      ...(name === undefined ? {} : { "Mcp-Name": name }),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL,
          "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toContain("application/json");
  const body: { result?: any; error?: any } = await response.json();
  return body;
};

const call = async (
  name: string,
  args: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<ToolResult> => {
  const body = await rpc("tools/call", { name, arguments: args }, name, headers);
  expect(body.error).toBeUndefined();
  const result: ToolResult = body.result;
  return result;
};

const textOf = (result: ToolResult): string => result.content[0]?.text ?? "";
const jsonOf = (result: ToolResult): any => {
  expect(result.isError).toBeFalsy();
  return JSON.parse(textOf(result));
};

describe("http", () => {
  it("serves /health", async () => {
    const response = await exports.default.fetch("https://mcp.arxivv.org/health");
    expect(await response.json()).toEqual({ ok: true, version: "0.1.0-test" });
  });

  it("answers unknown routes with problem+json", async () => {
    const response = await exports.default.fetch("https://mcp.arxivv.org/nope");
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await response.json()).toMatchObject({ code: "not-found", status: 404 });
  });
});

describe("tools/list", () => {
  it("lists the eight tools with input schemas", async () => {
    const { result } = await rpc("tools/list", {});
    const tools: Array<{ name: string; description: string; inputSchema: any }> = result.tools;
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "cite",
      "equation",
      "figure",
      "outline",
      "read",
      "references",
      "search_paper",
      "search_papers",
    ]);
    for (const tool of tools) {
      expect(tool.description).toContain(tool.name === "outline" ? "Start here" : "");
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.required).toContain(tool.name === "search_papers" ? "from" : "paper");
    }
  });
});

describe("tools/call", () => {
  it("outline returns the Outline JSON", async () => {
    expect(jsonOf(await call("outline", { paper: "1706.03762" }))).toEqual(outline);
  });

  it("outline passes wait through as ?wait=N", async () => {
    const result = jsonOf(await call("outline", { paper: "1706.03762v7", wait: 5 }));
    expect(result.inferred).toEqual({ status: "ready", tldr: "waited 5s" });
  });

  it("read returns section markdown by alias", async () => {
    const result = await call("read", { paper: "1706.03762", anchor: "S2.1" });
    expect(textOf(result)).toBe(sections["S2.1"]);
  });

  it("read truncates to maxTokens with a note", async () => {
    const result = await call("read", { paper: "1706.03762", anchor: "S2.SS1", maxTokens: 100 });
    const full = sections["S2.SS1"] ?? "";
    const more = Math.ceil((full.length - 400) / 4);
    expect(textOf(result)).toBe(
      `${full.slice(0, 400)}\n\n…[truncated: ${more} more tokens; fetch /1706.03762v7/sections/S2.SS1.md]`,
    );
  });

  it("cite resolves a paragraph", async () => {
    expect(jsonOf(await call("cite", { paper: "1706.03762", anchor: "S1.p2" }))).toEqual({
      text: "The Transformer relies entirely on attention, see Figure 1.",
      url: "https://arxivv.org/1706.03762v7/sections/S1.md",
      anchor: "S1.p2",
    });
  });

  it("cite resolves a section alias", async () => {
    const result = jsonOf(await call("cite", { paper: "1706.03762", anchor: "S2.1" }));
    expect(result.url).toBe("https://arxivv.org/1706.03762v7/sections/S2.SS1.md");
    expect(result.anchor).toBe("S2.SS1");
    expect(result.text).toMatch(/^2\.1 Attention\n\nAn attention function/u);
  });

  it("forwards the caller's IP to the edge for per-client rate limiting", async () => {
    const result = await call(
      "references",
      { paper: "1706.03762" },
      { "cf-connecting-ip": LIMITED_IP },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(`rate-limited: Too many requests from ${LIMITED_IP}`);
    const other = await call(
      "references",
      { paper: "1706.03762" },
      { "cf-connecting-ip": "192.0.2.1" },
    );
    expect(other.isError).toBeFalsy();
  });

  it("references returns all or one", async () => {
    const all = jsonOf(await call("references", { paper: "1706.03762" }));
    expect(all.references).toEqual(paper.content.bibliography);
    const one = jsonOf(await call("references", { paper: "1706.03762", id: "1" }));
    expect(one).toMatchObject({ id: "bib.bib1", arxivId: "1409.0473" });
  });

  it("figure finds by number", async () => {
    expect(jsonOf(await call("figure", { paper: "1706.03762", anchor: "F1" }))).toEqual(
      figures.figures[0],
    );
  });

  it("equation finds by id and by number", async () => {
    const expected = {
      id: "S2.E1",
      number: "1",
      latex: String.raw`\mathrm{Attention}(Q,K,V)=\mathrm{softmax}(\frac{QK^T}{\sqrt{d_k}})V`,
    };
    expect(jsonOf(await call("equation", { paper: "1706.03762", anchor: "E1" }))).toEqual(expected);
    expect(jsonOf(await call("equation", { paper: "1706.03762", anchor: "S2.E1" }))).toEqual(
      expected,
    );
  });

  it("search_paper ranks paragraphs by term matches", async () => {
    const hits = jsonOf(await call("search_paper", { paper: "1706.03762", query: "Attention" }));
    expect(hits.map((h: any) => h.anchor)).toEqual(["S2.SS1.p1", "S1.p2"]);
    expect(hits[0]).toMatchObject({ sectionId: "S2.SS1" });
    expect(hits[0].snippet).toContain("An attention function");
    const limited = jsonOf(
      await call("search_paper", { paper: "1706.03762", query: "attention recurrent", limit: 1 }),
    );
    expect(limited).toHaveLength(1);
  });

  it("maps edge problems to tool errors", async () => {
    const result = await call("outline", { paper: "9999.99999" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("not-found: Paper or anchor not found");
  });

  it("rejects invalid ids and unknown anchors as tool errors", async () => {
    const invalid = await call("read", { paper: "not-an-id", anchor: "S1" });
    expect(invalid.isError).toBe(true);
    expect(textOf(invalid)).toContain("Invalid arXiv id");
    const missing = await call("equation", { paper: "1706.03762", anchor: "E9" });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('No equation "E9"');
  });
});

describe("search_papers", () => {
  it("lists papers by date and returns a cursor for the next page", async () => {
    const first = jsonOf(
      await call("search_papers", { from: "2026-09-01", to: "2026-09-30", category: "cs.CL" }),
    );
    expect(first).toMatchObject({ from: "2026-09-01", to: "2026-09-30" });
    expect(first.papers.map((p: any) => p.id)).toEqual(["2609.00002"]);
    expect(first.next).toBeUndefined();
    expect(first.cursor).toBe("2026-09-02T09:00:00.000Z_2609.00002");

    const second = jsonOf(
      await call("search_papers", { from: "2026-09-01", to: "2026-09-30", cursor: first.cursor }),
    );
    expect(second.papers.map((p: any) => p.id)).toEqual(["2609.00001"]);
    expect(second.cursor).toBeUndefined();
  });

  it("validates dates before calling the edge", async () => {
    const { result, error } = await rpc(
      "tools/call",
      { name: "search_papers", arguments: { from: "Sept 1", to: "2026-09-30" } },
      "search_papers",
    );
    expect(error ?? result?.isError).toBeTruthy();
  });
});

describe("legacy clients", () => {
  it("serves 2025-era tools/call without the envelope", async () => {
    const response = await exports.default.fetch("https://mcp.arxivv.org/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "equation", arguments: { paper: "1706.03762", anchor: "E1" } },
      }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain("S2.E1");
  });
});
