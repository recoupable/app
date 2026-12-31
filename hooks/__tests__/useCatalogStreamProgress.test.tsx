// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCatalogStreamRead } from "../useCatalogStreamRead";

const SONGS = 60;
const isrc = (index: number) => `S${String(index).padStart(2, "0")}`;
const token = async () => "viewer";
let collected: number;
let status: string;
let run: string | undefined;
let calls: string[];
let fail: (path: string) => Response | null;
let onStatus: () => void;
let attempts: (index: number) => unknown;
let total: number;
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
        id: run,
        status,
        finished_at: null,
        coverage: Object.fromEntries(
          Array.from({ length: collected }, (_, i) => [isrc(i), attempts(i)]),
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
    latest_run: { id: run },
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
    pagination: { page, total_count: total, has_more: page * 25 < total },
    recordings: Array.from({ length: Math.min(25, total - first) }, (_, i) => ({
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
const start = () => {
  const view = renderHook(() => useCatalogStreamRead("a", 28, 0, token));
  const shown = (index: number) =>
    !!view.result.current.history?.recordings[index].latest_attempt;
  return { ...view, shown };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-29T12:00:00Z");
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  collected = 0;
  status = "running";
  run = "first";
  calls = [];
  fail = () => null;
  onStatus = () => {};
  attempts = attempt;
  total = SONGS;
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
it("shows songs at the first check after they arrive, reading only their pages", async () => {
  const { shown } = start();
  await advance(0);
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status"]);
  collected = 24;
  await advance(10000);
  expect(calls).toEqual(["status", "status", "page1"]);
  expect(shown(23)).toBe(true);
  collected = 26;
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status", "page1", "page2"]);
  expect(shown(25)).toBe(true);
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status"]);
});
it.each([
  ["reordered", (i: number) => ({ hash: `h${i}`, state: "complete" })],
  ["different", () => ({ hash: "other" })],
  ["null", () => null],
])("reads each page once when attempts are %s", async (_, change) => {
  collected = 31;
  attempts = change;
  start();
  await advance(200000);
  expect(calls.filter((call) => call !== "status")).toHaveLength(3);
});
it("reads a one-page catalog together with the status while songs arrive", async () => {
  total = 25;
  const { shown } = start();
  await advance(0);
  collected = 1;
  await advance(10000);
  expect(shown(0)).toBe(true);
  calls = [];
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  const respondNow = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/stream-tracking")) await held;
    return respondNow(url);
  });
  collected = 2;
  await advance(10000);
  expect(calls).toEqual(["page1"]);
  answer();
  await advance(0);
  expect(shown(1)).toBe(true);
  await advance(10000);
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status"]);
});
it("reads a new run's songs again", async () => {
  collected = SONGS;
  const { result } = start();
  await advance(0);
  collected = 0;
  await advance(10000);
  collected = 1;
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status", "page1"]);
  expect(result.current.error).toBe("");
});
const PAGES = ["page1", "page2", "page3"];
/** A second run replaces the first between checks, with 25 songs done. */
const swap = async () => {
  collected = 31;
  const view = start();
  await advance(0);
  run = "second";
  collected = 25;
  attempts = () => ({ hash: "second" });
  calls = [];
  const loaded = view.result.current.history?.recordings[0];
  const refreshed = () => view.result.current.history?.recordings[0] !== loaded;
  return { ...view, refreshed };
};
it("reads everything once when a second run replaces the first", async () => {
  const { refreshed } = await swap();
  await advance(10000);
  expect(refreshed()).toBe(true);
  expect(calls).toEqual(["status", ...PAGES]);
  collected = 26;
  await advance(10000);
  expect(calls.slice(4)).toEqual(["status", "page2"]);
});
it("reads everything once when the second run is stuck", async () => {
  const { refreshed } = await swap();
  await advance(10000);
  expect(refreshed()).toBe(true);
  await advance(200000);
  expect(calls.filter((call) => call !== "status")).toEqual(PAGES);
});
it.each(["/stream-tracking", "/streams?"])(
  "still reads everything when %s fails after a second run starts",
  async (path) => {
    const { refreshed, result } = await swap();
    fail = (url) =>
      url.includes(path) ? new Response("", { status: 503 }) : null;
    await advance(10000);
    expect(refreshed()).toBe(false);
    expect(result.current.error).toContain("retry");
    fail = () => null;
    calls = [];
    await advance(20000);
    expect(refreshed()).toBe(true);
    expect(result.current.error).toBe("");
    expect(calls).toEqual(["status", ...PAGES]);
  },
);
it("clears history and stops when a second run's catalog is not found", async () => {
  const { result } = await swap();
  fail = () => new Response("", { status: 404 });
  await advance(10000);
  expect(result.current.history).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
it("reads everything at each of 30 checks when runs have no id", async () => {
  run = undefined;
  start();
  await advance(86400000);
  expect(calls.filter((call) => call === "status")).toHaveLength(30);
  expect(calls.filter((call) => call === "page3")).toHaveLength(30);
});
it("reads everything when the run id disappears, then when it returns", async () => {
  start();
  await advance(0);
  calls = [];
  run = undefined;
  await advance(10000);
  run = "first";
  await advance(10000);
  await advance(10000);
  expect(calls).toEqual(["status", ...PAGES, "status", ...PAGES, "status"]);
});
it("reads everything again when the first load spans two runs", async () => {
  collected = 25;
  onStatus = () => {
    run = "second";
  };
  start();
  await advance(0);
  calls = [];
  await advance(20000);
  expect(calls).toEqual(["status", ...PAGES, "status"]);
});
it("reads everything when the catalog changes size", async () => {
  const { result } = start();
  await advance(0);
  collected = 1;
  total = 59;
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status", "page1", "page1", "page2", "page3"]);
  expect(result.current.history?.recordings).toHaveLength(59);
});
it("moves to the new period when the UTC day changes mid-run", async () => {
  vi.setSystemTime("2026-12-29T23:59:55Z");
  const { result } = start();
  await advance(0);
  expect(result.current.history?.periods.current.start).toBe("2026-11-30");
  await advance(10000);
  expect(result.current.history?.periods.current.start).toBe("2026-12-01");
});
it.each(["/stream-tracking", "/streams?"])(
  "keeps saved data through any broken %s response, then finishes",
  async (path) => {
    const answers = [
      () => new Response("", { status: 503 }),
      () => new Response(""),
      () => new Response('{"catalog_id":"a","rec'),
      () => Response.json({ status: "error" }),
      () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    const { result, shown } = start();
    await advance(0);
    collected = 1;
    for (const answer of answers) {
      fail = (url) => (url.includes(path) ? answer() : null);
      await advance(20000);
      expect(result.current.history?.recordings).toHaveLength(SONGS);
      expect(result.current.error).toContain("retry");
    }
    fail = () => null;
    collected = SONGS;
    status = "failed";
    await advance(20000);
    expect(shown(0) && shown(59)).toBe(true);
    expect(result.current.error).toBe("");
    expect(result.current.tracking?.latest_run?.status).toBe("failed");
    expect(vi.getTimerCount()).toBe(0);
  },
);
it.each([
  ["access is lost", () => new Response("", { status: 403 })],
  ["the response is malformed", () => Response.json({ catalog_id: "a" })],
])("clears history and stops when %s on an arrived page", async (_, answer) => {
  const { result } = start();
  await advance(0);
  collected = 1;
  fail = (url) => (url.includes("/streams?") ? answer() : null);
  await advance(10000);
  expect(result.current.history).toBeNull();
  expect(result.current.error).not.toBe("");
  expect(vi.getTimerCount()).toBe(0);
});
it("reads everything once when the run settles", async () => {
  start();
  await advance(0);
  collected = SONGS;
  status = "complete";
  calls = [];
  await advance(10000);
  expect(calls).toEqual(["status", "page1", "page2", "page3"]);
});
/** The first load reads pages and status together; let the status answer last. */
const settleDuringFirstLoad = () => {
  onStatus = () => {
    collected = SONGS;
    status = "complete";
  };
};
it("reads history again when a run settled during the first load", async () => {
  settleDuringFirstLoad();
  const { result, shown } = start();
  await advance(1);
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
  expect(shown(0) && shown(59)).toBe(true);
  expect(calls.filter((call) => call === "page1")).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
it("keeps the first history and retries when that second read fails", async () => {
  settleDuringFirstLoad();
  fail = (url) =>
    calls.includes("page3") && url.includes("/streams?")
      ? new Response("", { status: 503 })
      : null;
  const { result, shown } = start();
  await advance(1);
  expect(result.current.history?.recordings).toHaveLength(SONGS);
  expect(result.current.error).toContain("retry");
  fail = () => null;
  await advance(20000);
  expect(shown(0)).toBe(true);
  expect(result.current.error).toBe("");
  expect(vi.getTimerCount()).toBe(0);
});
it("reads a finished one-page catalog at most twice if its attempts stay null", async () => {
  total = 25;
  onStatus = () => {
    collected = 25;
    status = "complete";
  };
  const respondNow = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string) => {
    const body = await (await respondNow(url)).json();
    for (const row of body.recordings ?? []) row.latest_attempt = null;
    return Response.json(body);
  });
  start();
  await advance(600000);
  expect(calls.filter((call) => call === "page1")).toHaveLength(2);
});
it("does not read history twice when the first load is already complete", async () => {
  collected = SONGS;
  status = "complete";
  start();
  await advance(1);
  expect(calls.filter((call) => call === "page1")).toHaveLength(1);
});
it("picks up a song that arrived during the first load at the next check", async () => {
  onStatus = () => {
    collected = 1;
  };
  const { shown } = start();
  await advance(0);
  expect(shown(0)).toBe(false);
  await advance(10000);
  expect(shown(0)).toBe(true);
});
it("stops requests when it unmounts", async () => {
  const { unmount } = start();
  await advance(0);
  collected = 1;
  calls = [];
  unmount();
  await advance(600000);
  expect(calls).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
