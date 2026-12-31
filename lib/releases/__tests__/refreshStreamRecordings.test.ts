import { afterEach, expect, it, vi } from "vitest";
import { getReleaseStreamHistory } from "../getReleaseStreamHistory";
import { refreshStreamRecordings } from "../refreshStreamRecordings";
import { createPage, period } from "./streamHistoryFixture";
afterEach(() => vi.unstubAllGlobals());
const viewer = async () => "viewer";
const signal = () => new AbortController().signal;
const serve = (change: (page: ReturnType<typeof createPage>) => unknown) => {
  const fetcher = vi.fn(async (url: string) =>
    Response.json(
      change(createPage(Number(new URL(url).searchParams.get("page")))),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
const load = async () => {
  serve((page) => page);
  return getReleaseStreamHistory("catalog", period, viewer, signal());
};
it("replaces only the pages that hold the requested songs", async () => {
  const history = await load();
  const fetcher = serve((page) => ({
    ...page,
    recordings: page.recordings.map((row) => ({
      ...row,
      retrieved_at: "2026-12-30T00:00:00Z",
    })),
  }));
  const last = history.recordings[25].isrc;
  const next = await refreshStreamRecordings(history, [last], viewer, signal());
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toContain("page=2");
  expect(next?.recordings.map((row) => row.isrc)).toEqual(
    history.recordings.map((row) => row.isrc),
  );
  expect(next?.recordings[25].retrieved_at).toBe("2026-12-30T00:00:00Z");
  expect(next?.recordings[0]).toBe(history.recordings[0]);
  expect(next?.periods).toEqual(history.periods);
});
it("asks for a full reload, reading no pages, when a song is not loaded", async () => {
  const history = await load();
  const fetcher = serve((page) => page);
  const songs = [history.recordings[0].isrc, "NEW"];
  expect(
    await refreshStreamRecordings(history, songs, viewer, signal()),
  ).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  [
    "the catalog size changed",
    (page: ReturnType<typeof createPage>) => ({
      ...page,
      pagination: { ...page.pagination, total_count: 27 },
    }),
  ],
  [
    "songs moved between pages",
    (page: ReturnType<typeof createPage>) => ({
      ...page,
      recordings: page.recordings.map((row) => ({ ...row, isrc: "MOVED" })),
    }),
  ],
])("asks for a full reload when %s", async (_, change) => {
  const history = await load();
  serve(change);
  expect(
    await refreshStreamRecordings(
      history,
      [history.recordings[25].isrc],
      viewer,
      signal(),
    ),
  ).toBeNull();
});
