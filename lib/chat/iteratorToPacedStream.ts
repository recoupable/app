/** Main-thread time given to the replay before each frame. */
const WORK_PER_FRAME_MS = 2;

/** A wait this long let the browser paint, so earlier work no longer counts. */
const FRAME_MS = 16;

/**
 * Resolves in a new task once the browser has had a chance to paint, so typing,
 * clicks and rendering always get the rest of the frame. A hidden tab paints
 * nothing and runs neither frames nor prompt timers, so there it only takes a
 * message task, which is not throttled. A tab hidden mid-wait, or a stream that
 * has ended, moves on at once.
 */
const yieldUntilPainted = (ended: AbortSignal) =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    if (ended.aborted || document.visibilityState !== "visible") {
      port2.postMessage(null);
      return;
    }
    const proceed = () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", proceed);
      ended.removeEventListener("abort", proceed);
      port2.postMessage(null);
    };
    const frame = requestAnimationFrame(proceed);
    document.addEventListener("visibilitychange", proceed);
    ended.addEventListener("abort", proceed);
  });

/**
 * Measures how long the replay has kept the main thread busy since the last
 * frame, leaving out time spent waiting for the source, such as the network.
 *
 * Chunks already buffered arrive in one chain of microtasks, so a message task
 * posted when a read starts only runs once that chain has ended. If a read is
 * still pending by then, the thread is free and the rest of it is waiting.
 */
const createWorkClock = () => {
  let startedAt: number | undefined;
  let freeSince: number | undefined;
  let reading = false;
  let probing = false;

  return {
    readStarted() {
      reading = true;
      if (probing) return;
      probing = true;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        probing = false;
        if (reading) freeSince = performance.now();
      };
      port2.postMessage(null);
    },
    readEnded() {
      reading = false;
      const now = performance.now();
      const waited = freeSince === undefined ? 0 : now - freeSince;
      freeSince = undefined;
      startedAt =
        startedAt === undefined || waited >= FRAME_MS
          ? now
          : startedAt + waited;
    },
    isSpent: () =>
      performance.now() - (startedAt ?? Infinity) >= WORK_PER_FRAME_MS,
    reset() {
      startedAt = performance.now();
    },
  };
};

/**
 * Converts an async iterator to a stream, as `@workflow/ai` does internally,
 * but hands the main thread back on a time budget instead of after every chunk.
 *
 * The yield itself must stay: a buffered replay otherwise runs as one chain of
 * microtasks, and the browser cannot paint or handle Stop until it ends. Only
 * work counts towards it, so a live or very short answer is not held back.
 *
 * @param iterator - Source of the chunks, forwarded one to one and in order.
 * @param signal - Errors the stream with its reason and closes the source.
 * @returns A stream of the iterator's values.
 */
export function iteratorToPacedStream<T>(
  iterator: AsyncGenerator<T>,
  signal?: AbortSignal,
): ReadableStream<T> {
  const clock = typeof window === "undefined" ? undefined : createWorkClock();
  const ended = new AbortController();
  let onAbort: (() => void) | undefined;
  const stopListening = () => {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  };

  return new ReadableStream<T>({
    start(controller) {
      if (!signal) return;
      if (signal.aborted) return controller.error(signal.reason);
      onAbort = () => {
        stopListening();
        controller.error(signal.reason);
        ended.abort();
        // The stream already failed with the reason, so nobody awaits this.
        iterator.return(undefined).catch(() => undefined);
      };
      signal.addEventListener("abort", onAbort);
    },
    async pull(controller) {
      try {
        clock?.readStarted();
        const { value, done } = await iterator.next();
        clock?.readEnded();
        if (done) {
          stopListening();
          return controller.close();
        }
        controller.enqueue(value);
        if (clock?.isSpent()) {
          await yieldUntilPainted(ended.signal);
          clock.reset();
        }
      } catch (error) {
        stopListening();
        controller.error(error);
      }
    },
    async cancel() {
      stopListening();
      ended.abort();
      await iterator.return(undefined);
    },
  });
}
