import { Schema } from "effect";

const Count = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const QualityStats = Schema.Struct({
  errors: Count,
  sections: Count,
  paragraphs: Count,
  mathNodes: Count,
  mathWithoutLatex: Count,
  cites: Count,
  unresolvedCites: Count,
  figures: Count,
  figuresWithoutImages: Count,
}).annotate({
  identifier: "QualityStats",
  description: "Counts collected while building the tree",
});
export type QualityStats = typeof QualityStats.Type;

export const Quality = Schema.Struct({
  score: Schema.Finite.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  stats: QualityStats,
}).annotate({ identifier: "Quality", description: "Build quality score in [0, 1] and its inputs" });
export type Quality = typeof Quality.Type;
