import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  createCodePlugin as createStockPlugin,
  type CodeHighlighterPlugin,
  type HighlightOptions,
  type HighlightResult,
} from "@streamdown/code";
import { createCodePlugin } from "../createCodePlugin";
import { highlightCode } from "../highlightCode";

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

describe("createCodePlugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(SAMPLES)(
    "matches the stock plugin for %s",
    async (lang, code) => {
      // Shiki stops coloring a line after 500 ms, in the stock plugin too.
      // Hold its clock still so a slow machine cannot change either result.
      vi.spyOn(Date, "now").mockReturnValue(Date.now());
      const stock = createStockPlugin();
      const bounded = createCodePlugin();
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

  it("drops earlier versions of a growing block and keeps other blocks", async () => {
    const plugin = createCodePlugin();
    await highlight(plugin, "other()", "typescript");
    await highlight(plugin, "let a", "typescript");
    await highlight(plugin, "let a = 1", "typescript");
    expect(isCached(plugin, "let a = 1")).toBe(true);
    expect(isCached(plugin, "other()")).toBe(true);
    expect(isCached(plugin, "let a")).toBe(false);
  });

  it("highlights a dropped version again when it is shown again", async () => {
    const plugin = createCodePlugin();
    const first = await highlight(plugin, "let a");
    await highlight(plugin, "let a = 1");
    expect(await highlight(plugin, "let a")).toEqual(first);
  });

  it("evicts the least recently used block past the size limit", async () => {
    const plugin = createCodePlugin(100);
    await highlight(plugin, "a()", "typescript");
    await highlight(plugin, "b()", "typescript");
    expect(isCached(plugin, "a()")).toBe(true);
    await highlight(plugin, "c()", "typescript");
    expect(isCached(plugin, "b()")).toBe(false);
    expect(isCached(plugin, "a()")).toBe(true);
    expect(isCached(plugin, "c()")).toBe(true);
  });

  it("keeps the newest block even when it exceeds the limit alone", async () => {
    const plugin = createCodePlugin(1);
    await highlight(plugin, "let big = 1", "typescript");
    expect(isCached(plugin, "let big = 1")).toBe(true);
  });

  it("does not mix up blocks that differ only in the middle", async () => {
    const plugin = createCodePlugin();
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
    const plugin = createCodePlugin();
    const stock = createStockPlugin();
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
    const plugin = createCodePlugin();
    const themes = (color: string): HighlightOptions["themes"] => [
      { name: "mine", type: "light", fg: color, bg: "#ffffff" } as never,
      "github-dark",
    ];
    const colorOf = async (color: string) =>
      JSON.stringify(await highlight(plugin, "a", "ts", themes(color)));
    expect(await colorOf("#ff0000")).toContain("#ff0000");
    expect((await colorOf("#0000ff")).toLowerCase()).not.toContain("#ff0000");
  });

  it("recognizes the same languages as the stock plugin", () => {
    const plugin = createCodePlugin();
    const stock = createStockPlugin();
    const names = [
      ...stock.getSupportedLanguages(),
      ...[" TypeScript ", "ts", "py", "sh", "yml", "c++", "C#", "md"],
      ...["text", "plaintext", "ansi", "nope", "", "constructor", "__proto__"],
    ] as HighlightOptions["language"][];
    for (const name of names) {
      expect([name, plugin.supportsLanguage(name)]).toEqual([
        name,
        stock.supportsLanguage(name),
      ]);
    }
    expect(plugin.getSupportedLanguages()).toEqual(
      stock.getSupportedLanguages(),
    );
    expect(plugin.getThemes()).toEqual(stock.getThemes());
  });

  it.each([
    ["development", 1],
    ["production", 0],
  ])(
    "leaves a block plain when highlighting fails in %s",
    async (environment, reports) => {
      vi.stubEnv("NODE_ENV", environment);
      const error = vi.spyOn(console, "error").mockReturnValue();
      const callback = vi.fn();
      const options = {
        code: "a",
        language: "typescript",
        themes: ["no-such-theme", "github-dark"],
      } as unknown as HighlightOptions;
      const plugin = createCodePlugin();

      // Twice, since a failure must not be cached: the block may ask again.
      for (const attempt of [1, 2]) {
        expect(plugin.highlight(options, callback)).toBeNull();
        // Same pending load as the plugin's, so this settles with it.
        await expect(highlightCode(options)).rejects.toThrow("no-such-theme");
        await new Promise((resolve) => setTimeout(resolve));
        expect(error).toHaveBeenCalledTimes(reports * attempt);
      }
      expect(callback).not.toHaveBeenCalled();
    },
  );

  // The output checks above compare against the shiki that @streamdown/code
  // uses. If an upgrade moves one of the two, bump the pinned shiki to match.
  it("uses the same shiki version as @streamdown/code", () => {
    const versionIn = (modules: string) =>
      JSON.parse(readFileSync(path.join(modules, "shiki/package.json"), "utf8"))
        .version;
    const own = path.resolve("node_modules");
    const stock = path.resolve(
      realpathSync(path.join(own, "@streamdown/code")),
      "../..",
    );
    expect(versionIn(own)).toBe(versionIn(stock));
  });
});
