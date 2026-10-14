import { Db, type HarvestRunRow, type PaperRow, type PaperVersionRow } from "@arxivv/db";
import { Effect, Layer } from "effect";
import attention from "../../../packages/tree/test/fixtures/1706.03762v7.html?raw";
import oaiRecord from "./fixtures/oai-1706.03762.xml?raw";

/** In-memory `Db` (PGlite's `layerTest` needs node:fs migrations, which workerd lacks). */
export const makeFakeDb = () => {
  const papers = new Map<string, PaperRow>();
  const versions = new Map<string, Array<PaperVersionRow>>();
  const runs: Array<HarvestRunRow> = [];
  const service = Db.of({
    getPaper: (id) => Effect.sync(() => papers.get(id)),
    getLatestVersion: (id) => Effect.sync(() => papers.get(id)?.latestVersion),
    listVersions: (id) => Effect.sync(() => [...(versions.get(id) ?? [])]),
    upsertFromOai: (record) =>
      Effect.sync(() => {
        const now = new Date();
        const rows = versions.get(record.id) ?? [];
        const existing = new Set(rows.map((r) => r.version));
        const latestVersion = Math.max(...existing, ...record.versions.map((v) => v.version));
        const previous = papers.get(record.id);
        papers.set(record.id, {
          id: record.id,
          latestVersion,
          title: record.title,
          authors: record.authors,
          abstract: record.abstract,
          categories: [...record.categories],
          primaryCategory: record.categories[0] ?? "",
          license: record.license ?? null,
          doi: record.doi ?? null,
          journalRef: record.journalRef ?? null,
          comments: record.comments ?? null,
          reportNo: record.reportNo ?? null,
          submitter: record.submitter ?? null,
          harvestedAt: previous?.harvestedAt ?? now,
          updatedAt: now,
        });
        const newVersions: Array<number> = [];
        for (const v of record.versions) {
          if (existing.has(v.version)) continue;
          newVersions.push(v.version);
          rows.push({
            id: record.id,
            version: v.version,
            submittedAt: v.submittedAt,
            sourceType: v.sourceType ?? null,
            size: v.size ?? null,
            treeStatus: "none",
            treeBuiltAt: null,
            treeBuilder: null,
            treeSource: null,
            quality: null,
            inferredStatus: "none",
            inferredAt: null,
            inferredModel: null,
            inferredPrompt: null,
          });
        }
        rows.sort((a, b) => a.version - b.version);
        versions.set(record.id, rows);
        return { latestVersion, newVersions: newVersions.toSorted((a, b) => a - b) };
      }),
    markTreeStatus: (id, version, status, info) =>
      Effect.sync(() => {
        const row = versions.get(id)?.find((r) => r.version === version);
        if (row === undefined) return;
        row.treeStatus = status;
        if (info?.quality !== undefined) row.quality = info.quality;
        if (info?.builder !== undefined) row.treeBuilder = info.builder;
        if (info?.source !== undefined) row.treeSource = info.source;
      }),
    markInferredStatus: (id, version, status) =>
      Effect.sync(() => {
        const row = versions.get(id)?.find((r) => r.version === version);
        if (row !== undefined) row.inferredStatus = status;
      }),
    recordHarvestRun: (start) =>
      Effect.sync(() => {
        const row: HarvestRunRow = {
          id: runs.length + 1,
          ...start,
          records: 0,
          status: "running",
          startedAt: new Date(),
          finishedAt: null,
          error: null,
        };
        runs.push(row);
        return row;
      }),
    finishHarvestRun: (id, result) =>
      Effect.sync(() => {
        const row = runs.find((r) => r.id === id);
        if (row === undefined) return undefined;
        Object.assign(row, {
          records: result.records,
          status: result.status,
          error: result.error ?? null,
          finishedAt: new Date(),
        });
        return row;
      }),
  });
  return { papers, versions, runs, service, layer: Layer.succeed(Db, service) };
};

export const listRecords = (token?: string) =>
  oaiRecord
    .replaceAll("GetRecord", "ListRecords")
    .replace(
      "</ListRecords>",
      token === undefined
        ? "</ListRecords>"
        : `<resumptionToken>${token}</resumptionToken></ListRecords>`,
    );

const NO_SUCH_ID = `<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><error code="idDoesNotExist">Malformed or unknown identifier</error></OAI-PMH>`;

export interface Received {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

/** Fake arXiv behind `globalThis.fetch`: HTML for 1706.03762 v5–v7, 404 for v1, OAI-PMH, `/abs` echo. */
export const makeFakeArxiv = () => {
  const received: Array<Received> = [];
  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    received.push({
      url: url.href,
      method: request.method,
      headers: Object.fromEntries(request.headers),
    });
    if (url.host === "arxiv.org" && url.pathname.startsWith("/html/")) {
      const idv = url.pathname.slice("/html/".length);
      return ["1706.03762v7", "1706.03762v6", "1706.03762v5"].includes(idv)
        ? new Response(attention, { headers: { "Content-Type": "text/html" } })
        : new Response("Not found", { status: 404 });
    }
    if (url.host === "oaipmh.arxiv.org") {
      const verb = url.searchParams.get("verb");
      if (verb === "ListRecords") {
        const token = url.searchParams.get("resumptionToken");
        return new Response(token === null ? listRecords("page-2") : listRecords());
      }
      return new Response(
        url.searchParams.get("identifier") === "oai:arXiv.org:1706.03762" ? oaiRecord : NO_SUCH_ID,
        { headers: { "Content-Type": "text/xml" } },
      );
    }
    if (url.host === "arxiv.org" && url.pathname.startsWith("/abs/")) {
      return Response.json(
        { path: url.pathname, ua: request.headers.get("user-agent"), host: url.host },
        { headers: { "X-Upstream": "fake-arxiv" } },
      );
    }
    return new Response(`Unexpected fetch ${url.href}`, { status: 599 });
  };
  const count = (pattern: string) => received.filter((r) => r.url.includes(pattern)).length;
  return { received, handler, count };
};
