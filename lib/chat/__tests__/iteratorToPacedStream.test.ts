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

  /** Reads everything; each chunk costs `cost` ms of main-thread time. */
  const consume = (source: AsyncGenerator<number>, cost = 0) => {
    const received: number[] = [];
    const done = (async () => {
      const reader = iteratorToPacedStream(source).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        received.push(value);
        clock += cost;
      }
    })();
    return { received, done };
  };
  const replay = (total: number) => consume(count(total), 1);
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

  it("does not count waiting for the source as work", async () => {
    let send!: () => void;
    const wait = () => new Promise<void>((resolve) => (send = resolve));
    const { received, done } = consume(
      (async function* () {
        await wait();
        yield 0;
        await wait();
        yield 1;
      })(),
    );
    await settle();
    clock += 5;
    send();
    await settle();
    expect(received).toEqual([0]);
    clock += 5;
    send();
    await done;
    expect(received).toEqual([0, 1]);
    expect(frames).toHaveLength(0);
  });

  it("still counts work spread over chunks that arrive with short waits", async () => {
    const { received, done } = consume(
      (async function* () {
        for (let index = 0; index < 6; index++) {
          await settle();
          yield index;
        }
      })(),
      1,
    );
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const held = received.length;
    expect(held).toBeLessThan(6);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(received).toHaveLength(held);
    let finished = false;
    void done.then(() => (finished = true));
    while (!finished) {
      frames.shift()?.();
      await settle();
    }
    expect(received).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it.each(["abort", "cancel"])(
    "drops the frame it was waiting for on %s",
    async (how) => {
      const reason = new Error("stopped");
      const stop = new AbortController();
      const added = vi.spyOn(page, "addEventListener");
      const removed = vi.spyOn(page, "removeEventListener");
      const reader = iteratorToPacedStream(count(40), stop.signal).getReader();
      const received: number[] = [];
      let failure: unknown;
      const reading = (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          received.push(value);
          clock++;
        }
      })().catch((error) => (failure = error));
      await settle();
      expect(frames).toHaveLength(1);
      const delivered = received.length;
      if (how === "abort") stop.abort(reason);
      else await reader.cancel();
      await reading;
      expect(failure).toBe(how === "abort" ? reason : undefined);
      await settle();
      expect(received).toHaveLength(delivered);
      expect(cancelAnimationFrame).toHaveBeenCalledOnce();
      expect(frames).toHaveLength(1);
      expect(removed.mock.calls).toEqual(added.mock.calls);
    },
  );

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

it.each(["abort", "cancel"])(
  "handles a source that fails to close after %s",
  async (how) => {
    const failure = new Error("could not close");
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const stop = new AbortController();
    const source = count(100, () => {
      throw failure;
    });
    const reader = iteratorToPacedStream(source, stop.signal).getReader();
    await reader.read();
    if (how === "abort") {
      stop.abort("stopped");
      await expect(reader.read()).rejects.toBe("stopped");
    } else await expect(reader.cancel()).rejects.toBe(failure);
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  },
);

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
