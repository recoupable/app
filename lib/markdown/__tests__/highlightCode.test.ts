import { createHighlighter } from "shiki";
import { expect, it, vi } from "vitest";
import type { HighlightOptions } from "@streamdown/code";
import { highlightCode } from "../highlightCode";

vi.mock("shiki", async (importOriginal) => {
  const actual = await importOriginal<typeof import("shiki")>();
  return { ...actual, createHighlighter: vi.fn(actual.createHighlighter) };
});

const request: HighlightOptions = {
  code: "let a = 1",
  language: "typescript",
  themes: ["github-light", "github-dark"],
};

it("loads a language again after a failed download, then reuses it", async () => {
  const load = vi.mocked(createHighlighter);
  load.mockRejectedValueOnce(new Error("connection lost"));

  const failed = await Promise.allSettled([
    highlightCode(request),
    highlightCode(request),
  ]);
  expect(failed.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(load).toHaveBeenCalledOnce();

  const { tokens } = await highlightCode(request);
  expect(tokens[0].length).toBeGreaterThan(1);
  await highlightCode(request);
  expect(load).toHaveBeenCalledTimes(2);
});
