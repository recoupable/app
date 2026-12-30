import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCodePlugin,
  type CodeHighlighterPlugin,
  type HighlightOptions,
  type HighlightResult,
} from "@streamdown/code";
import { createBoundedCodePlugin } from "../createBoundedCodePlugin";

const THEMES: HighlightOptions["themes"] = ["github-light", "github-dark"];

const highlight = (
  plugin: CodeHighlighterPlugin,
  code: string,
  language = "ts",
  themes = THEMES,
) =>
  new Promise<HighlightResult>((resolve) => {
    const options = { code, language, themes } as HighlightOptions;
    const ready = plugin.highlight(options, resolve);
    if (ready) resolve(ready);
  });

const isCached = (plugin: CodeHighlighterPlugin, code: string) =>
  plugin.highlight({ code, language: "typescript", themes: THEMES }) !== null;

/** Real plugin that also exposes every result object its own cache retains. */
const createSpiedPlugin = () => {
  const retained: HighlightResult[] = [];
  const inner = createCodePlugin();
  const plugin: CodeHighlighterPlugin = {
    ...inner,
    highlight: (options, callback) =>
      inner.highlight(options, (result) => {
        retained.push(result);
        callback?.(result);
      }),
  };
  return { plugin, retained };
};

const SAMPLES: [string, string][] = [
  ["ts", "const a = `x\n${b}`;\n/* open\ncomment"],
  ["python", 'def f():\n    """doc\n    text"""\n    return 1\n'],
  ["html", "<script>\nconst a = 1;\n</script>\n<style>\na { color: red"],
  ["markdown", "# Title\n\n```js\nlet a = 1\n```\n\n- item"],
  ["bash", "cat <<EOF\nhello $USER\nEOF\necho done"],
  ["not-a-language", "plain text\n\nstays plain"],
  ["ts", ""],
  ["json", `{"long": "${"x y ".repeat(5000)}"}`],
  ["js", `const a = [${"1, 'b', ".repeat(40)}];\nlet c;`],
];
const ALTERNATE: HighlightOptions["themes"] = ["vitesse-light", "vitesse-dark"];

describe("createBoundedCodePlugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(SAMPLES)(
    "matches the stock plugin for %s",
    async (lang, code) => {
      // Shiki stops coloring a line after 500 ms, with or without this wrapper.
      // Hold its clock still so a slow machine cannot change either result.
      vi.spyOn(Date, "now").mockReturnValue(Date.now());
      const stock = createCodePlugin();
      const bounded = createBoundedCodePlugin(createCodePlugin());
      const step = Math.max(7, Math.ceil(code.length / 12));
      for (let end = 0; end < code.length + step; end += step) {
        const prefix = code.slice(0, end);
        const expected = await highlight(stock, prefix, lang);
        const actual = await highlight(bounded, prefix, lang);
        expect(actual.tokens).toEqual(expected.tokens);
        expect(actual.fg).toBe(expected.fg);
        expect(actual.bg).toBe(expected.bg);
        expect(actual.rootStyle).toBe(expected.rootStyle);
      }
    },
    60_000,
  );

  it("releases the tokens held by the package cache", async () => {
    const { plugin: inner, retained } = createSpiedPlugin();
    const plugin = createBoundedCodePlugin(inner);
    const results = [];
    for (const code of ["let a", "let a = 1", "let a = 1;\nlet b"]) {
      results.push(await highlight(plugin, code));
    }
    expect(retained).toHaveLength(3);
    expect(retained.every((result) => !result.tokens)).toBe(true);
    expect(results.map((result) => result.tokens.length)).toEqual([1, 1, 2]);
  });

  it("drops earlier versions of a growing block and keeps other blocks", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin());
    await highlight(plugin, "other()", "typescript");
    await highlight(plugin, "let a", "typescript");
    await highlight(plugin, "let a = 1", "typescript");
    expect(isCached(plugin, "let a = 1")).toBe(true);
    expect(isCached(plugin, "other()")).toBe(true);
    expect(isCached(plugin, "let a")).toBe(false);
  });

  it("highlights a dropped version again when it is shown again", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin());
    const first = await highlight(plugin, "let a");
    await highlight(plugin, "let a = 1");
    expect(await highlight(plugin, "let a")).toEqual(first);
  });

  it("evicts the least recently used block past the size limit", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin(), 100);
    await highlight(plugin, "a()", "typescript");
    await highlight(plugin, "b()", "typescript");
    expect(isCached(plugin, "a()")).toBe(true);
    await highlight(plugin, "c()", "typescript");
    expect(isCached(plugin, "b()")).toBe(false);
    expect(isCached(plugin, "a()")).toBe(true);
    expect(isCached(plugin, "c()")).toBe(true);
  });

  it("keeps the newest block even when it exceeds the limit alone", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin(), 1);
    await highlight(plugin, "let big = 1", "typescript");
    expect(isCached(plugin, "let big = 1")).toBe(true);
  });

  it("does not mix up blocks that differ only in the middle", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin());
    const block = (middle: string) =>
      `${"a".repeat(120)}\n${middle}\n${"z".repeat(120)}`;
    const text = async (code: string) =>
      (await highlight(plugin, code, "text")).tokens
        .map((line) => line.map((token) => token.content).join(""))
        .join("\n");
    expect(await text(block("one"))).toBe(block("one"));
    expect(await text(block("two"))).toBe(block("two"));
  });

  it("never mixes up code, languages or themes", async () => {
    const plugin = createBoundedCodePlugin(createCodePlugin());
    const stock = createCodePlugin();
    const requests: [string, string, HighlightOptions["themes"]][] = [];
    for (const code of ["let a = 1", "let a = 1 ", 'ts"]let a', "\0let a"]) {
      for (const language of ["ts", "python", "text", "unknown"]) {
        requests.push([code, language, THEMES], [code, language, ALTERNATE]);
      }
    }
    // Twice: once highlighted, once answered from the cache.
    for (const request of [...requests, ...requests]) {
      const { tokens, fg, bg } = await highlight(plugin, ...request);
      const expected = await highlight(stock, ...request);
      expect({ tokens, fg, bg }).toEqual({
        tokens: expected.tokens,
        fg: expected.fg,
        bg: expected.bg,
      });
    }
  });

  it("tells custom themes with the same name apart", async () => {
    const seen: unknown[] = [];
    const plugin = createBoundedCodePlugin({
      ...createCodePlugin(),
      highlight: ({ themes }) => {
        seen.push(themes[0]);
        return null;
      },
    });
    const theme = (fg: string) => ({ name: "mine", fg }) as never;
    void highlight(plugin, "a", "ts", [theme("red"), "github-dark"]);
    void highlight(plugin, "a", "ts", [theme("blue"), "github-dark"]);
    expect(seen).toHaveLength(2);
  });

  describe("when the package behaves differently", () => {
    const stock = createCodePlugin();
    const copy = (result: HighlightResult) => ({ ...result });
    const variants: Record<string, CodeHighlighterPlugin["highlight"]> = {
      "hands out copies": (options, callback) => {
        const ready = stock.highlight(options, (r) => callback?.(copy(r)));
        return ready && copy(ready);
      },
      "drops the last line": (options, callback) => {
        const trim = (r: HighlightResult) => {
          if (r.tokens.length > 1) r.tokens.pop();
          return r;
        };
        const ready = stock.highlight(options, (r) => callback?.(trim(r)));
        return ready;
      },
      "answers synchronously": (options) => ({
        tokens: [[{ content: options.code, offset: 0 }]],
      }),
    };

    it.each(Object.keys(variants))(
      "falls back to the package when it %s",
      async (name) => {
        const calls: string[] = [];
        const results: HighlightResult[] = [];
        const inner: CodeHighlighterPlugin = {
          ...stock,
          highlight: (options, callback) => {
            calls.push(options.code);
            const ready = variants[name](options, (result) => {
              results.push(result);
              callback?.(result);
            });
            if (ready) results.push(ready);
            return ready;
          },
        };
        const plugin = createBoundedCodePlugin(inner);
        const text = async (code: string) =>
          (await highlight(plugin, code, "text")).tokens
            .map((line) => line.map((token) => token.content).join(""))
            .join("\n");
        expect(await text(`first ${name}`)).toBe(`first ${name}`);
        calls.length = 0;
        expect(await text(`second ${name}`)).toBe(`second ${name}`);
        // From now on requests reach the package untouched, exactly once.
        expect(calls).toEqual([`second ${name}`]);
        expect(results.every((result) => result.tokens)).toBe(true);
      },
    );
  });
});
