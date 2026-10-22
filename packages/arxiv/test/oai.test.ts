import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isWithdrawn, parseOaiResponse, type OaiPage } from "../src/oai.ts";
import { idDoesNotExist, listLastPage, listWithToken, noRecordsMatch } from "./samples.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");

const page = (xml: string): OaiPage => {
  const parsed = parseOaiResponse(xml);
  if (parsed._tag !== "Page") throw new Error(`unexpected OAI error ${parsed.error.code}`);
  return parsed;
};

describe("parseOaiResponse", () => {
  it("parses the 1706.03762 GetRecord fixture", () => {
    const { records, resumptionToken } = page(fixture("oai-1706.03762.xml"));
    expect(records).toHaveLength(1);
    expect(resumptionToken).toBeUndefined();
    const [r] = records;
    if (r === undefined) throw new Error("no record");
    expect(r.id).toBe("1706.03762");
    expect(r.title).toBe("Attention Is All You Need");
    expect(r.submitter).toBe("Llion Jones");
    expect(r.categories).toEqual(["cs.CL", "cs.LG"]);
    expect(r.metadata.primaryCategory).toBe("cs.CL");
    expect(r.license).toBe("http://arxiv.org/licenses/nonexclusive-distrib/1.0/");
    expect(r.comments).toBe("15 pages, 5 figures");
    expect(r.doi).toBeUndefined();
    expect("doi" in r.metadata).toBe(false);
    expect(r.abstract).toMatch(/^The dominant sequence transduction models/u);
    expect(r.versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.versions[0]).toEqual({
      version: 1,
      submittedAt: new Date("2017-06-12T17:57:34Z"),
      sourceType: "D",
      size: "1102kb",
    });
    expect(r.versions[6]?.submittedAt).toEqual(new Date("2023-08-02T00:41:18Z"));
    expect(r.metadata.versions[6]).toEqual({
      version: 7,
      submittedAt: "2023-08-02T00:41:18.000Z",
      sourceType: "D",
    });
  });

  it("parses the ListRecords fixture", () => {
    const { records, resumptionToken } = page(fixture("oai-listrecords-cs-2026-10-13.xml"));
    expect(records.map((r) => r.id)).toEqual([
      "2601.17355",
      "2607.25330",
      "2608.10434",
      "2610.12570",
    ]);
    expect(resumptionToken).toBeUndefined();
    for (const r of records) expect(r.versions.length).toBeGreaterThan(0);
  });

  it("handles resumption tokens, deleted records and optional fields", () => {
    const { records, resumptionToken, completeListSize } = page(listWithToken);
    expect(resumptionToken).toBe("token|1001");
    expect(completeListSize).toBe(2500);
    expect(records.map((r) => r.id)).toEqual(["hep-th/9901001", "2610.00002"]);
    const [r] = records;
    expect(r).toMatchObject({
      title: "A Title Across Lines & More",
      abstract: "First line second line.",
      doi: "10.1000/xyz123",
      journalRef: "J. Phys. 1 (1999) 1",
      reportNo: "YITP-99-1",
      mscClass: "14J32",
      acmClass: "F.2.2",
      metadata: { doi: "10.1000/xyz123", primaryCategory: "math.AG" },
    });
    expect(r?.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(r?.versions[0]?.sourceType).toBeUndefined();
  });

  it("treats an empty resumption token as the last page", () => {
    const { records, resumptionToken, completeListSize } = page(listLastPage);
    expect(records).toHaveLength(1);
    expect(resumptionToken).toBeUndefined();
    expect(completeListSize).toBe(2500);
  });

  it("treats noRecordsMatch as an empty page", () => {
    expect(page(noRecordsMatch).records).toEqual([]);
  });

  it("surfaces OAI errors", () => {
    expect(parseOaiResponse(idDoesNotExist)).toMatchObject({
      _tag: "Error",
      error: { code: "idDoesNotExist" },
    });
  });

  it("rejects non-OAI documents", () => {
    expect(() => parseOaiResponse("<html></html>")).toThrow("Not an OAI-PMH response");
  });
});

describe("isWithdrawn", () => {
  it("flags source type I or a zero size", () => {
    const [withdrawn] = page(fixture("oai-listrecords-cs-2026-10-13.xml")).records;
    expect(withdrawn?.id).toBe("2601.17355");
    expect(isWithdrawn(withdrawn?.versions.at(-1) ?? {})).toBe(true);
    expect(isWithdrawn({ sourceType: "D", size: "0kb" })).toBe(true);
    expect(isWithdrawn({ sourceType: "D", size: "961kb" })).toBe(false);
    expect(isWithdrawn({ sourceType: null, size: null })).toBe(false);
  });
});
