import { Schema } from "effect";

const NEW_STYLE = String.raw`\d{4}\.\d{4,5}`;
const OLD_STYLE = String.raw`[a-z-]+(?:\.[A-Z]{2})?\/\d{7}`;
const ID = `(?:${NEW_STYLE}|${OLD_STYLE})`;

const PAPER_ID = new RegExp(`^${ID}$`, "u");
const IDV = new RegExp(`^${ID}v[1-9]\\d*$`, "u");
const PAPER_REF = new RegExp(`^(?<id>${ID})(?:v(?<version>[1-9]\\d*))?$`, "u");
const NEW_STYLE_ID = new RegExp(`^${NEW_STYLE}$`, "u");

export const PaperId = Schema.String.pipe(
  Schema.check(Schema.isPattern(PAPER_ID)),
  Schema.brand("PaperId"),
).annotate({
  identifier: "PaperId",
  description:
    "arXiv identifier without version: new style `1706.03762` or old style `hep-th/9901001`",
});
export type PaperId = typeof PaperId.Type;

export const Version = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))).annotate({
  identifier: "Version",
  description: "arXiv version number (1-based)",
});
export type Version = typeof Version.Type;

export const Idv = Schema.String.pipe(
  Schema.check(Schema.isPattern(IDV)),
  Schema.brand("Idv"),
).annotate({
  identifier: "Idv",
  description: "arXiv identifier with version, e.g. `1706.03762v7`",
});
export type Idv = typeof Idv.Type;

export interface PaperRef {
  readonly id: PaperId;
  readonly version?: Version;
}

export class InvalidPaperRef extends Schema.TaggedError<InvalidPaperRef>()("InvalidPaperRef", {
  input: Schema.String,
}) {}

export const parsePaperRef = (input: string): PaperRef | undefined => {
  const groups = PAPER_REF.exec(input)?.groups;
  if (groups?.["id"] === undefined) return undefined;
  const id = PaperId.make(groups["id"]);
  const raw = groups["version"];
  if (raw === undefined) return { id };
  const version = Number(raw);
  return Number.isSafeInteger(version) ? { id, version } : undefined;
};

export const formatIdv = (id: PaperId, version: Version): Idv => Idv.make(`${id}v${version}`);

export const splitIdv = (idv: Idv): { readonly id: PaperId; readonly version: Version } => {
  const at = idv.lastIndexOf("v");
  return { id: PaperId.make(idv.slice(0, at)), version: Number(idv.slice(at + 1)) };
};

export const isNewStyle = (id: PaperId): boolean => NEW_STYLE_ID.test(id);
