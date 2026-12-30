import type {
  CodeHighlighterPlugin,
  HighlightOptions,
  HighlightResult,
} from "@streamdown/code";

/**
 * Characters of highlighted source kept for instant re-display, about 3,000
 * lines. Tokens measured near 25 bytes per character in Chrome, so about 6 MB.
 */
const MAX_CACHED_CHARACTERS = 250_000;

// Shared by all instances because the package cache is too. Seeded from the
// clock so a hot reload of this file does not reuse earlier numbers.
let requestId = Date.now();

const cacheKey = ({ code, language, themes }: HighlightOptions) => {
  const names = themes.map((theme) =>
    typeof theme === "string" ? theme : theme.name,
  );
  return `${language}\0${names.join("\0")}\0${code}`;
};

/**
 * Wraps the Streamdown code plugin with a bounded cache.
 *
 * The package keeps the tokens of every version of a code block for the life of
 * the page. A streaming block produces a new version per update, so memory grows
 * with the square of its length. The package has no way to evict, but it hands
 * out the same object it caches, so we take the tokens and empty that object.
 * Its key per version stays and can pin that version's source text, which is
 * small next to the tokens.
 */
export function createBoundedCodePlugin(
  plugin: CodeHighlighterPlugin,
  maxCharacters = MAX_CACHED_CHARACTERS,
): CodeHighlighterPlugin {
  // Map order doubles as recency: oldest first.
  const cache = new Map<string, HighlightResult>();
  let cachedCharacters = 0;

  const drop = (key: string) => {
    if (cache.delete(key)) cachedCharacters -= key.length;
  };

  const store = (key: string, result: HighlightResult) => {
    for (const cachedKey of cache.keys()) {
      // Same key, or an earlier version of this growing block.
      if (key.startsWith(cachedKey)) drop(cachedKey);
    }
    cache.set(key, result);
    cachedCharacters += key.length;
    for (const cachedKey of cache.keys()) {
      if (cachedCharacters <= maxCharacters || cachedKey === key) break;
      drop(cachedKey);
    }
  };

  return {
    ...plugin,
    highlight(options, callback) {
      const key = cacheKey(options);
      const cached = cache.get(key);
      if (cached) {
        cache.delete(key);
        cache.set(key, cached);
        return cached;
      }

      const take = (packageResult: HighlightResult) => {
        const { tokens, fg, bg, themeName, rootStyle } = packageResult;
        const result: HighlightResult = {
          tokens: tokens.slice(0, -1),
          fg,
          bg,
          themeName,
          rootStyle,
        };
        for (const property of Object.keys(packageResult)) {
          Reflect.deleteProperty(packageResult, property);
        }
        store(key, result);
        return result;
      };

      // The extra last line makes each request unique, so the package never
      // answers with an object emptied earlier. Grammars tokenize line by line
      // from the top, so it cannot affect the lines before it.
      const code = `${options.code}\n${requestId++}`;
      const ready = plugin.highlight({ ...options, code }, (packageResult) => {
        const result = take(packageResult);
        callback?.(result);
      });
      return ready ? take(ready) : null;
    },
  };
}
