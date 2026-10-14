import { Idv } from "@arxivv/schema";
import { describe, expect, it } from "vitest";
import { arxivUrls, htmlAssetUrl, upstreamHost } from "../src/hosts.ts";

describe("upstreamHost", () => {
  it.each([
    ["arxivv.org", "arxiv.org"],
    ["export.arxivv.org", "export.arxiv.org"],
    ["oaipmh.arxivv.org", "oaipmh.arxiv.org"],
    ["rss.arxivv.org", "rss.arxiv.org"],
    ["RSS.arxivv.org", "rss.arxiv.org"],
    ["edge-dev.jxd.workers.dev", "arxiv.org"],
    ["localhost", "arxiv.org"],
    ["localhost:8787", "arxiv.org"],
    ["example.com", "arxiv.org"],
  ])("%s → %s", (host, upstream) => {
    expect(upstreamHost(host)).toBe(upstream);
  });

  it("does not proxy our own non-mirror subdomains", () => {
    expect(upstreamHost("docs.arxivv.org")).toBeUndefined();
    expect(upstreamHost("mcp.arxivv.org")).toBeUndefined();
  });
});

describe("arxivUrls", () => {
  it("builds new-style URLs", () => {
    expect(arxivUrls(Idv.make("1706.03762v7"))).toEqual({
      abs: "https://arxiv.org/abs/1706.03762v7",
      pdf: "https://arxiv.org/pdf/1706.03762v7",
      html: "https://arxiv.org/html/1706.03762v7",
    });
  });

  it("keeps the slash in old-style ids", () => {
    expect(arxivUrls(Idv.make("hep-th/9901001v1")).html).toBe(
      "https://arxiv.org/html/hep-th/9901001v1",
    );
    expect(htmlAssetUrl(Idv.make("math.AG/0601001v2"), "x1.png")).toBe(
      "https://arxiv.org/html/math.AG/0601001v2/x1.png",
    );
  });

  it("builds asset URLs", () => {
    expect(htmlAssetUrl(Idv.make("1706.03762v7"), "Figures/ModalNet-21.png")).toBe(
      "https://arxiv.org/html/1706.03762v7/Figures/ModalNet-21.png",
    );
  });
});
