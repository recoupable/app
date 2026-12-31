import type { HighlightOptions, HighlightResult } from "@streamdown/code";
import { createHighlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { resolveCodeLanguage } from "./resolveCodeLanguage";

const engine = createJavaScriptRegexEngine({ forgiving: true });

// One per language and theme pair, so each grammar loads once.
const highlighters = new Map<string, ReturnType<typeof createHighlighter>>();

const themeName = (theme: HighlightOptions["themes"][number]) =>
  typeof theme === "string" ? theme : (theme.name ?? "custom");

/** Highlights code with Shiki. Unknown languages come back as plain text. */
export async function highlightCode({
  code,
  language,
  themes,
}: HighlightOptions): Promise<HighlightResult> {
  const lang = resolveCodeLanguage(language) ?? "text";
  const key = JSON.stringify([lang, themes]);
  let loading = highlighters.get(key);
  if (!loading) {
    loading = createHighlighter({ themes, langs: [lang], engine });
    highlighters.set(key, loading);
  }

  const highlighter = await loading.catch((error) => {
    // A failed download must not leave the language uncolored until a reload.
    if (highlighters.get(key) === loading) highlighters.delete(key);
    throw error;
  });
  const [light, dark] = themes.map(themeName);
  return highlighter.codeToTokens(code, { lang, themes: { light, dark } });
}
