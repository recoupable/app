import type {
  CodeHighlighterPlugin,
  HighlightOptions,
  HighlightResult,
} from "@streamdown/code";
import { createBoundedCache } from "./createBoundedCache";

/**
 * Characters of highlighted source kept for instant re-display, about 3,000
 * lines. Tokens measured near 25 bytes per character in Chrome, so about 6 MB.
 */
const MAX_CACHED_CHARACTERS = 250_000;

// Shared by all instances because the package cache is too. Seeded from the
// clock so a hot reload of this file does not reuse earlier numbers.
let requestId = Date.now();

// JSON delimits itself, so no language or theme can run into the code. The code
// comes last so that a longer version of a block starts with its earlier key.
const cacheKey = ({ code, language, themes }: HighlightOptions) =>
  JSON.stringify([language, themes]) + code;

/** Whether the package kept the marker line and still caches this object. */
const isOwnedAsExpected = (
  result: HighlightResult,
  cached: HighlightResult | null,
  marker: string,
) =>
  result === cached &&
  result.tokens.length > 1 &&
  result.tokens
    .at(-1)
    ?.map(({ content }) => content)
    .join("") === marker;

/** Copies the result without its marker line, then empties the original. */
const takeResult = (packageResult: HighlightResult): HighlightResult => {
  const { tokens, fg, bg, themeName, rootStyle } = packageResult;
  for (const property of Object.keys(packageResult)) {
    Reflect.set(packageResult, property, undefined);
  }
  return { tokens: tokens.slice(0, -1), fg, bg, themeName, rootStyle };
};

/**
 * Wraps the Streamdown code plugin with a bounded cache.
 *
 * The package keeps the tokens of every version of a code block for the life of
 * the page. A streaming block produces a new version per update, so memory grows
 * with the square of its length. The package has no way to evict, but it hands
 * out the same object it caches, so we take the tokens and empty that object.
 * What stays is one short key and one empty object per highlight.
 *
 * If the package ever stops working that way, requests go to it untouched.
 */
export function createBoundedCodePlugin(
  plugin: CodeHighlighterPlugin,
  maxCharacters = MAX_CACHED_CHARACTERS,
): CodeHighlighterPlugin {
  const cache = createBoundedCache<HighlightResult>(maxCharacters);
  let isUnexpected = false;

  return {
    ...plugin,
    highlight(options, callback) {
      if (isUnexpected) return plugin.highlight(options, callback);
      const key = cacheKey(options);
      const cached = cache.get(key);
      if (cached) return cached;

      const fallBack = () => {
        isUnexpected = true;
        return plugin.highlight(options, callback);
      };
      // The marker line makes each request unique, so the package never answers
      // with an object emptied earlier. Grammars tokenize line by line from the
      // top, so it cannot affect the lines before it.
      const marker = String(requestId++);
      const request = { ...options, code: `${options.code}\n${marker}` };
      const ready = plugin.highlight(request, (packageResult) => {
        const packageCached = plugin.highlight(request);
        if (!isOwnedAsExpected(packageResult, packageCached, marker)) {
          const stockResult = fallBack();
          if (stockResult) callback?.(stockResult);
          return;
        }
        const result = takeResult(packageResult);
        cache.set(key, result);
        callback?.(result);
      });
      return ready ? fallBack() : null;
    },
  };
}
