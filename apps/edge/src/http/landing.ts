/**
 * The root page on arxivv.org. Everything else on the host is a drop-in proxy
 * to arXiv, so this is the one place a visitor learns what arXivv is and that
 * it is independent of arXiv (decision 52).
 */

/** Wording recommended by arXiv's brand guidelines for products using its API. */
export const ARXIV_ACKNOWLEDGEMENT =
  "Thank you to arXiv for use of its open access interoperability. This service was not reviewed or approved by, nor does it necessarily express or reflect the policies or opinions of, arXiv.";

export const INDEPENDENCE_NOTICE =
  "arXivv is an independent experiment and is not affiliated with, endorsed by, or operated by arXiv or Cornell University. The name was chosen for convenience: swap one letter in an arXiv URL. arXiv is a registered trademark of Cornell University.";

export const CONTACT = "x@jxd.dev";

const links = {
  docs: "https://docs.arxivv.org",
  mcp: "https://arxivv.org/mcp",
  openapi: "https://arxivv.org/openapi.json",
  source: "https://github.com/jamiedavenport/arxivv.org",
  arxiv: "https://arxiv.org",
  arxivBrand: "https://info.arxiv.org/brand/brand-guidelines.html",
} as const;

export const landingMarkdown = (): string => `# arXivv

> ${INDEPENDENCE_NOTICE}

The missing data layer for arXiv, built for AI and LLMs. Every arXiv paper as
Markdown, JSON and plain text, plus an MCP server, served from the same URLs
you already use.

Two rules:

1. Drop-in: swap \`arxiv.org\` for \`arxivv.org\` and every arXiv path keeps working.
2. Our formats: add an extension to a paper id, e.g. https://arxivv.org/1706.03762.md

- Documentation: ${links.docs}
- MCP server: ${links.mcp}
- OpenAPI: ${links.openapi}
- Source: ${links.source}

${ARXIV_ACKNOWLEDGEMENT} Questions or concerns, including from arXiv: ${CONTACT}.
`;

const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const landingHtml = (): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>arXivv</title>
<meta name="description" content="arXivv: every arXiv paper as Markdown, JSON and plain text, for AI and LLMs. An independent experiment, not affiliated with arXiv.">
<style>
  :root { color-scheme: light dark; --fg: #1a1a1a; --bg: #fff; --muted: #555; --accent: #b31b1b; --notice: #fff4e5; --notice-fg: #5c3b00; }
  @media (prefers-color-scheme: dark) { :root { --fg: #eee; --bg: #111; --muted: #aaa; --notice: #3a2a10; --notice-fg: #ffd9a0; } }
  body { margin: 0; font: 16px/1.55 system-ui, -apple-system, Segoe UI, sans-serif; color: var(--fg); background: var(--bg); }
  main { max-width: 42rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
  .notice { background: var(--notice); color: var(--notice-fg); border-radius: 8px; padding: .9rem 1rem; margin: 0 0 1.5rem; font-size: .95rem; }
  h1 { font-size: 2rem; margin: .5rem 0 .25rem; } h2 { font-size: 1.15rem; margin-top: 1.75rem; }
  code { font: .9em ui-monospace, SFMono-Regular, Menlo, monospace; }
  pre { background: rgba(127,127,127,.12); padding: .75rem 1rem; border-radius: 6px; overflow-x: auto; }
  a { color: var(--accent); } footer { margin-top: 2.5rem; color: var(--muted); font-size: .85rem; }
  ol li { margin: .35rem 0; }
</style>
</head>
<body>
<main>
  <p class="notice"><strong>Not arXiv.</strong> ${escape(INDEPENDENCE_NOTICE)}</p>
  <h1>arXivv</h1>
  <p>The missing data layer for arXiv, built for AI and LLMs. Every arXiv paper as Markdown, JSON and plain text, plus an MCP server, served from the URLs you already use.</p>
  <h2>Two rules</h2>
  <ol>
    <li><strong>Drop-in:</strong> swap <code>arxiv.org</code> for <code>arxivv.org</code> and every arXiv path keeps working.</li>
    <li><strong>Our formats:</strong> add an extension to a paper id.</li>
  </ol>
<pre>curl https://arxivv.org/1706.03762.md
curl https://arxivv.org/1706.03762v7.json
curl https://arxivv.org/1706.03762/outline.json</pre>
  <h2>Links</h2>
  <ul>
    <li><a href="${links.docs}">Documentation</a></li>
    <li><a href="${links.mcp}">MCP server</a> (<code>${links.mcp}</code>)</li>
    <li><a href="${links.openapi}">OpenAPI</a></li>
    <li><a href="${links.source}">Source on GitHub</a></li>
    <li><a href="${links.arxiv}">arXiv.org</a>, the real thing</li>
  </ul>
  <footer>
    <p>${escape(ARXIV_ACKNOWLEDGEMENT)} (<a href="${links.arxivBrand}">arXiv brand guidelines</a>)</p>
    <p>Questions or concerns, including from arXiv: <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>
  </footer>
</main>
</body>
</html>
`;

/** Markdown for agents and curl; HTML for browsers. */
export const prefersMarkdown = (accept: string | undefined): boolean => {
  if (accept === undefined) return false;
  const a = accept.toLowerCase();
  return (a.includes("text/markdown") || a.includes("text/plain")) && !a.includes("text/html");
};
