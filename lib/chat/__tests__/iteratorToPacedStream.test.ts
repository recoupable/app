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

/** Counts the event-loop turns other work gets while the replay is running. */
const countTurns = async (work: () => Promise<unknown>) => {
  let turns = 0;
  let running = true;
  const turn = () => {
    if (!running) return;
    turns++;
    setImmediate(turn);
  };
  setImmediate(turn);
  await work();
  running = false;
  return turns;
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
  beforeEach(() => vi.stubGlobal("window", {}));

  it("keeps handing the main thread back during a long replay", async () => {
    // 1 ms of work per chunk: 400 chunks are 400 ms, so about 25 to 50 frames.
    const turns = await countTurns(() =>
      readAll(iteratorToPacedStream(count(400)), () => clock++),
    );
    expect(turns).toBeGreaterThanOrEqual(25);
    expect(turns).toBeLessThan(200);
  });

  it("does not pause while there is still frame time left", async () => {
    const channel = vi.fn();
    vi.stubGlobal("MessageChannel", channel);
    const received = await readAll(iteratorToPacedStream(count(400)));
    expect(received).toEqual(Array.from({ length: 400 }, (_, i) => i));
    expect(channel).not.toHaveBeenCalled();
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
