import type { Quality, QualityStats } from "@arxivv/schema";

const ratio = (part: number, whole: number) => part / Math.max(1, whole);

export const qualityScore = (stats: QualityStats): number => {
  if (stats.paragraphs === 0) return 0;
  const raw =
    1 -
    Math.min(1, 0.02 * stats.errors) -
    (stats.sections === 0 ? 0.6 : 0) -
    0.3 * ratio(stats.mathWithoutLatex, stats.mathNodes) -
    0.1 * ratio(stats.unresolvedCites, stats.cites) -
    0.1 * ratio(stats.figuresWithoutImages, stats.figures);
  return Math.round(Math.min(1, Math.max(0, raw)) * 10_000) / 10_000;
};

export const scoreQuality = (stats: QualityStats): Quality => ({
  score: qualityScore(stats),
  stats,
});
