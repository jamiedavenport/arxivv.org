import type { Idv } from "@arxivv/schema";

export const ARXIV_HOSTS = {
  "arxivv.org": "arxiv.org",
  "export.arxivv.org": "export.arxiv.org",
  "oaipmh.arxivv.org": "oaipmh.arxiv.org",
  "rss.arxivv.org": "rss.arxiv.org",
} as const satisfies Record<string, string>;

export type ArxivvHost = keyof typeof ARXIV_HOSTS;
export type ArxivHost = (typeof ARXIV_HOSTS)[ArxivvHost];

const isArxivvHost = (hostname: string): hostname is ArxivvHost =>
  Object.hasOwn(ARXIV_HOSTS, hostname);

export const upstreamHost = (hostname: string): ArxivHost | undefined => {
  const host = hostname.toLowerCase().replace(/:\d+$/u, "").replace(/\.$/u, "");
  if (isArxivvHost(host)) return ARXIV_HOSTS[host];
  return host.endsWith(".arxivv.org") ? undefined : "arxiv.org";
};

export const arxivUrls = (idv: Idv) => ({
  abs: `https://arxiv.org/abs/${idv}`,
  pdf: `https://arxiv.org/pdf/${idv}`,
  html: `https://arxiv.org/html/${idv}`,
});

export const htmlAssetUrl = (idv: Idv, path: string): string =>
  `https://arxiv.org/html/${idv}/${path.replace(/^\/+/u, "")}`;
