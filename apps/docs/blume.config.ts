import { defineConfig } from "blume";
import { openapi } from "blume/reference";

export default defineConfig({
  title: "arXivv",
  description: "The missing data layer for arXiv, built for AI and LLMs.",
  content: {
    root: "docs",
  },
  deployment: {
    site: "https://docs.arxivv.org",
  },
  agents: {
    llmsTxt: {
      enabled: true,
      details:
        "arXivv serves every arXiv paper as Markdown, JSON and plain text: append an extension to a paper ID, e.g. `https://arxivv.org/1706.03762.md`. Swap `arxiv.org` for `arxivv.org` in any existing URL and it keeps working. Agents can also connect to the stateless MCP server at `https://mcp.arxivv.org/mcp` (also reachable at `https://arxivv.org/mcp`).",
    },
  },
  navigation: {
    tabs: [
      { label: "Guides", path: "/" },
      { label: "API reference", path: "/api" },
    ],
  },
  reference: [
    openapi({
      route: "/api",
      sources: [{ label: "arXivv API", route: "/api", spec: "./openapi.json" }],
    }),
  ],
});
