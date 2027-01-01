import type { BundledLanguage, ThemedToken } from "shiki";
let engine: ReturnType<typeof createEngine>;
async function createEngine() {
  const { createHighlighter, bundledLanguages } = await import("shiki");
  const { createJavaScriptRegexEngine } =
    await import("shiki/engine/javascript");
  const highlighter = await createHighlighter({
    themes: ["github-light", "github-dark"],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return { highlighter, bundledLanguages };
}
export type SyntaxToken = Pick<ThemedToken, "offset" | "content"> & {
  light: string;
  dark: string;
};
export async function tokensFor(
  source: string,
  tag: string,
): Promise<SyntaxToken[]> {
  const language = tag.trim().toLowerCase();
  if (!language || !source || language === "text") {
    return [];
  }
  const { highlighter, bundledLanguages } = await (engine ??= createEngine());
  if (!Object.hasOwn(bundledLanguages, language)) {
    return [];
  }
  await highlighter.loadLanguage(bundledLanguages[language]);
  const lines = highlighter.codeToTokensWithThemes(source, {
    lang: language as BundledLanguage,
    themes: { light: "github-light", dark: "github-dark" },
  });
  return lines.flat().map(({ offset, content, variants }) => ({
    offset,
    content,
    light: variants.light.color,
    dark: variants.dark.color,
  }));
}
