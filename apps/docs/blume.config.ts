import { defineConfig } from "blume";
import { script } from "blume/analytics";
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
  analytics: [
    script({
      content: `window.op=window.op||function(){var n=[];return new Proxy(function(){arguments.length&&n.push([].slice.call(arguments))},{get:function(t,r){return"q"===r?n:function(){n.push([r].concat([].slice.call(arguments)))}},has:function(t,r){return"q"===r}})}();window.op("init",{clientId:"41c9428d-d2f8-4f92-95fe-831ec17b2d66",trackScreenViews:true,trackOutgoingLinks:true,trackAttributes:true});`,
    }),
    script({ src: "https://openpanel.dev/op1.js", strategy: "defer" }),
  ],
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
