import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { Idv, PaperId, formatIdv, isNewStyle, parsePaperRef, splitIdv } from "../src/index.ts";

describe("parsePaperRef", () => {
  it.each([
    ["1706.03762", "1706.03762", undefined],
    ["1706.03762v7", "1706.03762", 7],
    ["0704.0001", "0704.0001", undefined],
    ["2401.12345v12", "2401.12345", 12],
    ["hep-th/9901001", "hep-th/9901001", undefined],
    ["hep-th/9901001v1", "hep-th/9901001", 1],
    ["math.AG/0601001", "math.AG/0601001", undefined],
    ["math.AG/0601001v2", "math.AG/0601001", 2],
    ["solv-int/9901001v3", "solv-int/9901001", 3],
  ])("parses %s", (input, id, version) => {
    expect(parsePaperRef(input)).toEqual(version === undefined ? { id } : { id, version });
  });

  it.each([
    "",
    "1706.037",
    "1706.037621",
    "17060.03762",
    "1706.03762v",
    "1706.03762v0",
    "1706.03762v01",
    "1706.03762V7",
    " 1706.03762",
    "arXiv:1706.03762",
    "hep-th/990100",
    "hep-th/99010012",
    "HEP-TH/9901001",
    "math.ag/0601001",
    "math.AGX/0601001",
    "hep-th9901001",
    "1706.03762v99999999999999999999",
  ])("rejects %j", (input) => {
    expect(parsePaperRef(input)).toBeUndefined();
  });
});

describe("idv helpers", () => {
  it("formats and splits", () => {
    const id = Schema.decodeUnknownSync(PaperId)("solv-int/9901001");
    const idv = formatIdv(id, 3);
    expect(idv).toBe("solv-int/9901001v3");
    expect(splitIdv(idv)).toEqual({ id, version: 3 });
    expect(Schema.decodeUnknownSync(Idv)(idv)).toBe(idv);
  });

  it("detects new-style ids", () => {
    expect(isNewStyle(Schema.decodeUnknownSync(PaperId)("1706.03762"))).toBe(true);
    expect(isNewStyle(Schema.decodeUnknownSync(PaperId)("hep-th/9901001"))).toBe(false);
  });

  it("validates schemas", () => {
    expect(() => Schema.decodeUnknownSync(PaperId)("1706.03762v7")).toThrow("Expected");
    expect(() => Schema.decodeUnknownSync(Idv)("1706.03762")).toThrow("Expected");
    expect(() => Schema.decodeUnknownSync(Idv)("1706.03762v0")).toThrow("Expected");
  });
});
