// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCatalogStreamRead } from "../useCatalogStreamRead";
import { useReleaseStreams } from "../useReleaseStreams";
vi.mock("@/lib/releases/getReleaseStreamCatalogs", () => ({
  getReleaseStreamCatalogs: async () => [{ id: "a", name: "A" }],
}));

const SONGS = 60;
const isrc = (index: number) => `S${String(index).padStart(2, "0")}`;
const token = async () => "viewer";
let collected: number;
let status: string;
let calls: string[];
let fail: (path: string) => Response | null;
let onStatus: () => void;
const attempt = (index: number) =>
  index < collected ? { state: "complete", hash: `h${index}` } : null;
const respond = (url: URL) => {
  if (url.pathname.endsWith("/stream-tracking")) {
    calls.push("status");
    onStatus();
    return {
      catalog_id: "a",
      tracking: { enabled: true },
      latest_run: {
        status,
        finished_at: null,
        coverage: Object.fromEntries(
          Array.from({ length: collected }, (_, i) => [isrc(i), attempt(i)]),
        ),
      },
    };
  }
  const page = Number(url.searchParams.get("page"));
  const start = url.searchParams.get("since")!;
  const shift = (days: number) =>
    new Date(Date.parse(start) + days * 86400000).toISOString().slice(0, 10);
  calls.push(`page${page}`);
  const first = (page - 1) * 25;
  return {
    catalog_id: "a",
    provider: "luminate",
    platform: "all_dsps",
    territory: "worldwide",
    metric: "daily_streams",
    periods: {
      current: { start, end_exclusive: shift(28) },
      previous: { start: shift(-28), end_exclusive: start },
      days: 28,
      timezone: "UTC",
    },
    pagination: { page, total_count: SONGS, has_more: page * 25 < SONGS },
    recordings: Array.from({ length: Math.min(25, SONGS - first) }, (_, i) => ({
      isrc: isrc(first + i),
      provider_recording_id: "p",
      retrieved_at: null,
      state: "incomplete",
      latest_attempt: attempt(first + i),
      days: [],
    })),
  };
};
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const start = (initial: string[]) => {
  const watched = { current: initial };
  const view = renderHook(() =>
    useCatalogStreamRead("a", 28, 0, token, null, watched),
  );
  const shown = (index: number) =>
    !!view.result.current.history?.recordings[index].latest_attempt;
  return { ...view, watched, shown };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-29T12:00:00Z");
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  collected = 0;
  status = "running";
  calls = [];
  fail = () => null;
  onStatus = () => {};
  vi.stubGlobal("fetch", async (url: string) => {
    const failure = fail(url);
    return failure ?? Response.json(respond(new URL(url, "http://api")));
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("shows a selected song at the next check, reading only its page", async () => {
  const { shown } = start([isrc(30)]);
  await advance(0);
  collected = 5;
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status"]);
  collected = 31;
  await advance(10000);
  expect(calls).toEqual(["status", "status", "page2"]);
  expect(shown(30)).toBe(true);
  expect(shown(0)).toBe(false);
  await advance(10000);
  expect(calls.at(-1)).toBe("status");
});
it("waits for every selected song, since totals stay blank until then", async () => {
  const { shown } = start([isrc(10), isrc(30), "not-in-catalog"]);
  await advance(0);
  collected = 11;
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status"]);
  collected = 31;
  await advance(10000);
  expect(calls).toEqual(["status", "status", "page1", "page2"]);
  expect(shown(10) && shown(30)).toBe(true);
});
it("follows a new selection without restarting the sequence", async () => {
  const { watched, rerender, shown } = start([]);
  await advance(0);
  collected = 31;
  await advance(10000);
  calls = [];
  watched.current = [isrc(0)];
  rerender();
  await advance(9999);
  expect(calls).toEqual([]);
  await advance(1);
  expect(calls).toEqual(["status", "page1"]);
  expect(shown(0)).toBe(true);
});
it("passes the panel's watched songs through to polling", async () => {
  const { result } = renderHook(() => useReleaseStreams("workspace", token));
  await advance(0);
  const { watchSongs } = result.current;
  calls = [];
  act(() => watchSongs([isrc(30)]));
  expect(calls).toEqual([]);
  collected = 31;
  await advance(10000);
  expect(calls).toEqual(["status", "page2"]);
  expect(result.current.watchSongs).toBe(watchSongs);
});
it("keeps the loaded period when the UTC day changes mid-run", async () => {
  vi.setSystemTime("2026-12-29T23:59:55Z");
  const { result } = start([isrc(0)]);
  await advance(0);
  const before = result.current.history?.periods;
  collected = 1;
  await advance(10000);
  expect(result.current.history?.recordings[0].latest_attempt).toBeTruthy();
  expect(result.current.history?.periods).toEqual(before);
});
it("keeps saved data and retries when the selected page fails", async () => {
  const { result, shown } = start([isrc(0)]);
  await advance(0);
  collected = 1;
  fail = (url) =>
    url.includes("/streams?") ? new Response("", { status: 503 }) : null;
  await advance(10000);
  expect(result.current.history?.recordings).toHaveLength(SONGS);
  expect(result.current.error).toContain("retry");
  fail = () => null;
  await advance(20000);
  expect(shown(0)).toBe(true);
  expect(result.current.error).toBe("");
});
it("clears history when access is lost on the selected page", async () => {
  const { result } = start([isrc(0)]);
  await advance(0);
  collected = 1;
  fail = (url) =>
    url.includes("/streams?") ? new Response("", { status: 403 }) : null;
  await advance(10000);
  expect(result.current.history).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
it("reads everything once, not the selection as well, when the run settles", async () => {
  start([isrc(0)]);
  await advance(0);
  collected = SONGS;
  status = "complete";
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status", "page1", "page2", "page3"]);
});
it("reads history again when a run settled during the first load", async () => {
  // The first load reads pages and status together; the status answers last.
  onStatus = () => {
    collected = SONGS;
    status = "complete";
  };
  const { result, shown } = start([]);
  await advance(0);
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
  expect(shown(0)).toBe(true);
  expect(shown(59)).toBe(true);
  expect(calls.filter((call) => call === "page1")).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
it("does not read history twice when the first load is already complete", async () => {
  collected = SONGS;
  status = "complete";
  start([]);
  await advance(0);
  expect(calls.filter((call) => call === "page1")).toHaveLength(1);
});
it("still reloads mid-run when a song arrived during the first load", async () => {
  onStatus = () => {
    collected = 1;
  };
  const { shown } = start([]);
  await advance(0);
  expect(shown(0)).toBe(false);
  await advance(60000);
  expect(shown(0)).toBe(true);
});
it("stops requests when it unmounts", async () => {
  const { unmount } = start([isrc(0)]);
  await advance(0);
  collected = 1;
  calls = [];
  unmount();
  await advance(600000);
  expect(calls).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
