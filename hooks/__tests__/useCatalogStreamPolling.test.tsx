// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { source, tracking } from "./releaseStreamHookFixture";
import { useCatalogStreamRead } from "../useCatalogStreamRead";
const token = async () => "viewer";
const transient = () => new Error("Could not load streams. Please retry.");
const start = () =>
  renderHook(() => useCatalogStreamRead("a", 28, 0, token)).result;
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
let hidden = false;
let version = 0;
const setHidden = (value: boolean) =>
  act(async () => {
    hidden = value;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  });
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  version = 0;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  source.history.mockImplementation(async () => ({
    catalog_id: "a",
    version: ++version,
    recordings: [],
  }));
});
it("reads history only at the start and end of a run that never moves", async () => {
  source.request.mockResolvedValue(tracking("a", "queued"));
  start();
  await advance(290000);
  expect(source.request).toHaveBeenCalledTimes(30);
  expect(source.history).toHaveBeenCalledTimes(1);
  await advance(86400000);
  expect(source.request.mock.calls.length).toBeLessThan(60);
  expect(source.history).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
it("shows the finished history of a run that outlasts the first five minutes", async () => {
  source.request.mockResolvedValue(tracking("a", "running"));
  const result = start();
  await advance(1200000);
  source.request.mockResolvedValue(tracking("a", "complete", 1));
  await advance(130000);
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
  expect(result.current.history).toMatchObject({ version: 2 });
  expect(vi.getTimerCount()).toBe(0);
});
it.each([undefined, null, "text", [["ISRC0", {}]]])(
  "reads history at each of 30 checks when coverage is %j",
  async (coverage) => {
    source.request.mockResolvedValue({
      ...tracking("a"),
      latest_run: {
        id: "run",
        status: "running",
        finished_at: null,
        coverage,
      },
    });
    start();
    await advance(86400000);
    expect(source.request).toHaveBeenCalledTimes(30);
    expect(source.history).toHaveBeenCalledTimes(30);
    expect(vi.getTimerCount()).toBe(0);
  },
);
it.each(["complete", "partial", "failed", "cancelled"])(
  "reads history after the status reports %s, then stops",
  async (status) => {
    source.request
      .mockResolvedValueOnce(tracking("a", "running"))
      .mockImplementation(async () => {
        expect(source.history).toHaveBeenCalledTimes(1);
        return tracking("a", status);
      });
    const result = start();
    await advance(600000);
    expect(source.history).toHaveBeenCalledTimes(2);
    expect(result.current.history).toMatchObject({ version: 2 });
    expect(result.current.tracking?.latest_run?.status).toBe(status);
    expect(vi.getTimerCount()).toBe(0);
  },
);
it("does not poll a hidden tab after its initial read", async () => {
  hidden = true;
  source.request.mockResolvedValue(tracking("a", "running"));
  start();
  await advance(600000);
  expect(source.request).toHaveBeenCalledTimes(1);
  expect(source.history).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
it("catches up at once when a tab hidden past the polling window returns", async () => {
  source.request.mockResolvedValue(tracking("a", "running"));
  const result = start();
  await advance(0);
  await setHidden(true);
  await advance(3600000);
  source.request.mockResolvedValue(tracking("a", "complete", 1));
  expect(source.request).toHaveBeenCalledTimes(1);
  await setHidden(false);
  expect(result.current.history).toMatchObject({ version: 2 });
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
});
it("does not count hidden time towards the hour", async () => {
  source.request.mockResolvedValue(tracking("a", "running"));
  start();
  await advance(400000);
  await setHidden(true);
  await advance(7200000);
  await setHidden(false);
  expect(source.history).toHaveBeenCalledTimes(1);
  const checks = source.request.mock.calls.length;
  await advance(60000);
  expect(source.request).toHaveBeenCalledTimes(checks + 1);
});
it("does not poll early when the tab is switched between polls", async () => {
  source.request.mockResolvedValue(tracking("a", "running"));
  start();
  await advance(1000);
  await setHidden(true);
  await setHidden(false);
  expect(source.request).toHaveBeenCalledTimes(1);
  await advance(9000);
  expect(source.request).toHaveBeenCalledTimes(2);
});
it("retains saved data across a transient background failure and retries", async () => {
  source.request
    .mockResolvedValueOnce(tracking("a", "queued"))
    .mockRejectedValueOnce(transient())
    .mockResolvedValue(tracking("a", "queued"));
  const result = start();
  await advance(10000);
  expect(result.current.history?.catalog_id).toBe("a");
  expect(result.current.tracking?.latest_run?.status).toBe("queued");
  expect(result.current.error).toContain("retry");
  await advance(20000);
  expect(source.request).toHaveBeenCalledTimes(3);
  expect(result.current.error).toBe("");
});
it("keeps retrying the final history read when the connection drops at completion", async () => {
  source.request
    .mockResolvedValueOnce(tracking("a", "running"))
    .mockResolvedValue(tracking("a", "complete", 1));
  const result = start();
  await advance(0);
  source.history
    .mockRejectedValueOnce(transient())
    .mockRejectedValueOnce(transient());
  await advance(10000);
  expect(result.current.history).toMatchObject({ version: 1 });
  expect(result.current.tracking?.latest_run?.status).toBe("running");
  expect(result.current.error).toContain("retry");
  await advance(40000);
  expect(result.current.history).toMatchObject({ version: 2 });
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
  expect(result.current.error).toBe("");
  expect(vi.getTimerCount()).toBe(0);
});
it("stops at 30 checks when the connection never returns", async () => {
  source.request
    .mockResolvedValueOnce(tracking("a", "running"))
    .mockRejectedValue(transient());
  const result = start();
  await advance(86400000);
  expect(source.request).toHaveBeenCalledTimes(30);
  expect(result.current.history).toMatchObject({ version: 1 });
  expect(result.current.error).toContain("retry");
  expect(vi.getTimerCount()).toBe(0);
});
it("recovers from a short outage late in a long run", async () => {
  source.request.mockResolvedValue(tracking("a", "running"));
  const result = start();
  await advance(900000);
  source.request.mockRejectedValueOnce(transient());
  await advance(100000);
  source.request.mockResolvedValue(tracking("a", "complete", 1));
  await advance(120000);
  expect(result.current.tracking?.latest_run?.status).toBe("complete");
  expect(result.current.error).toBe("");
});
it("clears saved history when access is lost during a status poll", async () => {
  source.request
    .mockResolvedValueOnce(tracking("a", "running"))
    .mockRejectedValue(
      new Error("Stream data is unavailable in this workspace."),
    );
  const result = start();
  await advance(10000);
  expect(result.current.history).toBeNull();
  expect(result.current.error).toContain("unavailable");
  expect(vi.getTimerCount()).toBe(0);
});
