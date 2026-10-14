import type { Tokens } from "@arxivv/schema";

export const countTokens = (text: string): Tokens => ({
  approx: Math.ceil(text.length / 4),
  method: "chars/4",
});
