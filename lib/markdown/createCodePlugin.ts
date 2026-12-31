import { bundledLanguages, type BundledLanguage } from "shiki";
import type {
  CodeHighlighterPlugin,
  HighlightOptions,
  HighlightResult,
} from "@streamdown/code";
import { createBoundedCache } from "./createBoundedCache";
import { highlightCode } from "./highlightCode";
import { resolveCodeLanguage } from "./resolveCodeLanguage";

/** Characters of highlighted source kept for instant re-display. */
const MAX_CACHED_CHARACTERS = 1_000_000;

// JSON delimits itself, so no language or theme can run into the code. The code
// comes last so that a longer version of a block starts with its earlier key.
const cacheKey = ({ code, language, themes }: HighlightOptions) =>
  JSON.stringify([language, themes]) + code;

/**
 * Streamdown code plugin with a bounded cache.
 *
 * Replaces the plugin from @streamdown/code, which keeps the tokens of every
 * version of a streaming block for the life of the page, so memory grows with
 * the square of the block's length.
 */
export function createCodePlugin(
  maxCharacters = MAX_CACHED_CHARACTERS,
): CodeHighlighterPlugin {
  const cache = createBoundedCache<HighlightResult>(maxCharacters);

  return {
    name: "shiki",
    type: "code-highlighter",
    supportsLanguage: (language) => resolveCodeLanguage(language) !== null,
    getSupportedLanguages: () =>
      Object.keys(bundledLanguages) as BundledLanguage[],
    getThemes: () => ["github-light", "github-dark"],
    highlight(options, callback) {
      const key = cacheKey(options);
      const cached = cache.get(key);
      if (cached) return cached;

      highlightCode(options)
        .then((result) => {
          cache.set(key, result);
          callback?.(result);
        })
        .catch((error) => {
          // The block stays plain text, and its next request tries again.
          if (process.env.NODE_ENV === "development")
            console.error("Failed to highlight code:", error);
        });
      return null;
    },
  };
}
