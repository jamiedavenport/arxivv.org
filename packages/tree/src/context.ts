import type { Footnote } from "@arxivv/schema";
import type { Element } from "./parse.ts";

export interface Counts {
  errors: number;
  mathNodes: number;
  mathWithoutLatex: number;
  cites: number;
  unresolvedCites: number;
}

export interface Context {
  readonly idv: string;
  readonly counts: Counts;
  readonly bibIds: ReadonlySet<string>;
  readonly footnotes: Array<Footnote>;
  readonly footnoteIds: Set<string>;
  readonly pendingNotes: Array<{ readonly id: string; readonly el: Element }>;
  readonly usedParagraphIds: Set<string>;
  generated: number;
}

export const makeContext = (idv: string, bibIds: ReadonlySet<string>): Context => ({
  idv,
  counts: { errors: 0, mathNodes: 0, mathWithoutLatex: 0, cites: 0, unresolvedCites: 0 },
  bibIds,
  footnotes: [],
  footnoteIds: new Set(),
  pendingNotes: [],
  usedParagraphIds: new Set(),
  generated: 0,
});

export const generateId = (ctx: Context, prefix: string): string => {
  ctx.generated += 1;
  return `${prefix}${ctx.generated}`;
};
