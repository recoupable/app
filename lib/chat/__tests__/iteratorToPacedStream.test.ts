import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { iteratorToPacedStream } from "@/lib/chat/iteratorToPacedStream";

async function* count(total: number, onReturn?: () => void) {
  try {
    for (let index = 0; index < total; index++) yield index;
  } finally {
    onReturn?.();
  }
}

const readAll = async (
  stream: ReadableStream<number>,
  onChunk?: () => void,
) => {
  const received: number[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return received;
    received.push(value);
    onChunk?.();
  }
};

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("in a browser", () => {
  let frames: Array<() => void>;
  let page: EventTarget & { visibilityState: string };
  beforeEach(() => {
    frames = [];
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", page);
    vi.stubGlobal("requestAnimationFrame", (frame: () => void) =>
      frames.push(frame),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  /** Reads everything; each chunk costs 1 ms of main-thread time. */
  const replay = (total: number) => {
    const received: number[] = [];
    const done = (async () => {
      const reader = iteratorToPacedStream(count(total)).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        received.push(value);
        clock++;
      }
    })();
    return { received, done };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("waits for a painted frame after each small slice of work", async () => {
    const { received, done } = replay(40);
    await settle();
    const firstSlice = received.length;
    expect(firstSlice).toBeGreaterThan(0);
    expect(firstSlice).toBeLessThan(10);
    await settle();
    expect(received).toHaveLength(firstSlice);
    let painted = 0;
    while (received.length < 40) {
      frames.shift()!();
      painted++;
      await settle();
    }
    await done;
    expect(painted).toBeGreaterThan(4);
    expect(received).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it("never waits for a frame or a timer in a hidden tab", async () => {
    page.visibilityState = "hidden";
    const timer = vi.spyOn(globalThis, "setTimeout");
    const { received, done } = replay(400);
    await done;
    expect(received).toHaveLength(400);
    expect(frames).toHaveLength(0);
    expect(timer).not.toHaveBeenCalled();
  });

  it("carries on when the tab is hidden while waiting for a frame", async () => {
    const { received, done } = replay(40);
    await settle();
    expect(received.length).toBeLessThan(40);
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await done;
    expect(received).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it("does not pause while there is still work time left", async () => {
    const received = await readAll(iteratorToPacedStream(count(400)));
    expect(received).toHaveLength(400);
    expect(frames).toHaveLength(0);
  });
});

it("never yields on the server, where there is nothing to paint", async () => {
  const channel = vi.fn();
  vi.stubGlobal("MessageChannel", channel);
  await readAll(iteratorToPacedStream(count(400)), () => (clock += 100));
  expect(channel).not.toHaveBeenCalled();
});

it("passes on a source failure after the chunks before it", async () => {
  const failure = new Error("source failed");
  const reader = iteratorToPacedStream(
    (async function* () {
      yield 1;
      throw failure;
    })(),
  ).getReader();
  expect(await reader.read()).toEqual({ done: false, value: 1 });
  await expect(reader.read()).rejects.toBe(failure);
});

it("errors immediately when the signal was already aborted", async () => {
  const reason = new Error("stopped");
  const reader = iteratorToPacedStream(
    count(3),
    AbortSignal.abort(reason),
  ).getReader();
  await expect(reader.read()).rejects.toBe(reason);
});

it("errors with the abort reason and closes the source", async () => {
  const reason = new Error("stopped");
  const closed = vi.fn();
  const stop = new AbortController();
  const reader = iteratorToPacedStream(
    count(100, closed),
    stop.signal,
  ).getReader();
  await reader.read();
  stop.abort(reason);
  await expect(reader.read()).rejects.toBe(reason);
  await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
});

it("closes the source and stops listening when the reader cancels", async () => {
  const closed = vi.fn();
  const stop = new AbortController();
  const remove = vi.spyOn(stop.signal, "removeEventListener");
  const reader = iteratorToPacedStream(
    count(100, closed),
    stop.signal,
  ).getReader();
  await reader.read();
  await reader.cancel();
  expect(closed).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
});

it("passes a falsy abort reason through unchanged", async () => {
  const stop = new AbortController();
  const reader = iteratorToPacedStream(count(100), stop.signal).getReader();
  await reader.read();
  stop.abort(0);
  await expect(reader.read()).rejects.toBe(0);
});

it.each([
  ["completes", () => count(3), undefined],
  [
    "fails",
    async function* () {
      yield 1;
      throw new Error("source failed");
    },
    undefined,
  ],
  ["is aborted", () => count(100), new Error("stopped")],
])("stops listening once the stream %s", async (_ending, source, reason) => {
  const stop = new AbortController();
  const listeners = new Set<unknown>();
  const { addEventListener, removeEventListener } = AbortSignal.prototype;
  vi.spyOn(stop.signal, "addEventListener").mockImplementation((...args) => {
    listeners.add(args[1]);
    addEventListener.apply(stop.signal, args);
  });
  vi.spyOn(stop.signal, "removeEventListener").mockImplementation((...args) => {
    listeners.delete(args[1]);
    removeEventListener.apply(stop.signal, args);
  });
  const reader = iteratorToPacedStream(source(), stop.signal).getReader();
  await reader.read();
  expect(listeners.size).toBe(1);
  if (reason) stop.abort(reason);
  const drain = async () => {
    while (!(await reader.read()).done);
  };
  await drain().catch(() => undefined);
  expect(listeners.size).toBe(0);
});
