import type { OaiRecord, OaiVersion } from "@arxivv/db";
import type { PaperMetadata } from "@arxivv/schema";
import { isTag, type Element } from "domhandler";
import { getAttributeValue, getChildren, textContent } from "domutils";
import { parseDocument } from "htmlparser2";

export type ArxivRecord = OaiRecord & {
  readonly acmClass?: string | undefined;
  readonly mscClass?: string | undefined;
  readonly metadata: PaperMetadata;
};

export interface OaiError {
  readonly code: string;
  readonly message: string;
}

export interface OaiPage {
  readonly records: ReadonlyArray<ArxivRecord>;
  readonly resumptionToken?: string;
  readonly completeListSize?: number;
}

export type OaiResponse =
  | { readonly _tag: "Error"; readonly error: OaiError }
  | ({ readonly _tag: "Page" } & OaiPage);

const children = (parent: Element, name: string): Element[] =>
  getChildren(parent).filter((node): node is Element => isTag(node) && node.name === name);

const child = (parent: Element, name: string): Element | undefined => children(parent, name)[0];

const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

const text = (parent: Element, name: string): string | undefined => {
  const el = child(parent, name);
  if (el === undefined) return undefined;
  const value = collapse(textContent(el));
  return value === "" ? undefined : value;
};

const required = (parent: Element, name: string): string => {
  const value = text(parent, name);
  if (value === undefined) throw new Error(`arXivRaw record is missing <${name}>`);
  return value;
};

export const parseRfc2822 = (value: string): Date => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid RFC 2822 date: ${value}`);
  return date;
};

/** A withdrawal: source flag `I` ("ignore") or an empty submission, as arxiv-browse decides. */
export const isWithdrawn = (version: {
  readonly sourceType?: string | null | undefined;
  readonly size?: string | null | undefined;
}): boolean => (version.sourceType?.includes("I") ?? false) || version.size === "0kb";

const parseVersion = (el: Element): OaiVersion => {
  const raw = getAttributeValue(el, "version") ?? "";
  const version = Number(/^v([1-9]\d*)$/u.exec(raw)?.[1]);
  if (!Number.isSafeInteger(version)) throw new Error(`Invalid arXivRaw version: ${raw}`);
  return {
    version,
    submittedAt: parseRfc2822(required(el, "date")),
    sourceType: text(el, "source_type"),
    size: text(el, "size"),
  };
};

export const parseArxivRaw = (raw: Element): ArxivRecord => {
  const versions = children(raw, "version")
    .map(parseVersion)
    .toSorted((a, b) => a.version - b.version);
  const categories = required(raw, "categories").split(" ");
  const primaryCategory = categories[0];
  if (versions.length === 0 || primaryCategory === undefined) {
    throw new Error("arXivRaw record has no versions or categories");
  }
  const license = text(raw, "license");
  const doi = text(raw, "doi");
  const journalRef = text(raw, "journal-ref");
  const comments = text(raw, "comments");
  const reportNo = text(raw, "report-no");
  const record = {
    id: required(raw, "id"),
    title: required(raw, "title"),
    authors: required(raw, "authors"),
    abstract: text(raw, "abstract") ?? "",
    categories,
    submitter: text(raw, "submitter"),
    acmClass: text(raw, "acm-class"),
    mscClass: text(raw, "msc-class"),
    versions,
    license,
    doi,
    journalRef,
    comments,
    reportNo,
  };
  return {
    ...record,
    metadata: {
      title: record.title,
      authors: record.authors,
      abstract: record.abstract,
      categories,
      primaryCategory,
      ...(license === undefined ? {} : { license }),
      ...(doi === undefined ? {} : { doi }),
      ...(journalRef === undefined ? {} : { journalRef }),
      ...(comments === undefined ? {} : { comments }),
      ...(reportNo === undefined ? {} : { reportNo }),
      versions: versions.map(({ version, submittedAt, sourceType }) =>
        sourceType === undefined
          ? { version, submittedAt: submittedAt.toISOString() }
          : { version, submittedAt: submittedAt.toISOString(), sourceType },
      ),
    },
  };
};

export const parseOaiResponse = (xml: string): OaiResponse => {
  const doc = parseDocument(xml, { xmlMode: true });
  const root = doc.children.find((node): node is Element => isTag(node) && node.name === "OAI-PMH");
  if (root === undefined) throw new Error("Not an OAI-PMH response");
  const error = child(root, "error");
  if (error !== undefined) {
    const code = getAttributeValue(error, "code") ?? "unknown";
    if (code !== "noRecordsMatch") {
      return { _tag: "Error", error: { code, message: collapse(textContent(error)) } };
    }
    return { _tag: "Page", records: [] };
  }
  const verb = child(root, "GetRecord") ?? child(root, "ListRecords");
  if (verb === undefined) throw new Error("OAI-PMH response has no GetRecord or ListRecords");
  const records = children(verb, "record").flatMap((record) => {
    const header = child(record, "header");
    if (header !== undefined && getAttributeValue(header, "status") === "deleted") return [];
    const metadata = child(record, "metadata");
    const raw = metadata && child(metadata, "arXivRaw");
    return raw ? [parseArxivRaw(raw)] : [];
  });
  const token = child(verb, "resumptionToken");
  const resumptionToken = token && collapse(textContent(token));
  const size = token && Number(getAttributeValue(token, "completeListSize"));
  return {
    _tag: "Page",
    records,
    ...(resumptionToken ? { resumptionToken } : {}),
    ...(size !== undefined && Number.isSafeInteger(size) ? { completeListSize: size } : {}),
  };
};
