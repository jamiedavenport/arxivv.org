export const BUILDER_VERSION = "0.1.0";

export {
  type Anchor,
  type AnchorKind,
  type SectionInfo,
  inlineToText,
  listSections,
  resolveAnchor,
  sectionAlias,
  slugify,
} from "./anchors.ts";
export { type BuildOptions, type BuildResult, buildTree } from "./build.ts";
export { type ListFiguresOptions, listFigures } from "./figures.ts";
export { qualityScore, scoreQuality } from "./quality.ts";
export {
  type BlockRenderOptions,
  type MarkdownMetadata,
  type RenderMarkdownInput,
  renderBlocks,
  renderInlines,
  renderMarkdown,
  renderSection,
} from "./render/markdown.ts";
export { type RenderOutlineInput, renderOutline } from "./render/outline.ts";
export { renderText } from "./render/text.ts";
export { countTokens } from "./tokens.ts";
