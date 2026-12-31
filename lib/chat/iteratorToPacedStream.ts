/** Main-thread time given to the replay before each frame. */
const WORK_PER_FRAME_MS = 2;

/**
 * Resolves in a new task once the browser has had a chance to paint, so typing,
 * clicks and rendering always get the rest of the frame. A hidden tab paints
 * nothing and runs neither frames nor prompt timers, so there it only takes a
 * message task, which is not throttled; a tab hidden mid-wait moves on at once.
 */
const yieldUntilPainted = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    if (document.visibilityState !== "visible") {
      port2.postMessage(null);
      return;
    }
    const proceed = () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", proceed);
      port2.postMessage(null);
    };
    const frame = requestAnimationFrame(proceed);
    document.addEventListener("visibilitychange", proceed);
  });

/**
 * Converts an async iterator to a stream, as `@workflow/ai` does internally,
 * but hands the main thread back on a time budget instead of after every chunk.
 *
 * The yield itself must stay: a buffered replay otherwise runs as one chain of
 * microtasks, and the browser cannot paint or handle Stop until it ends.
 *
 * @param iterator - Source of the chunks, forwarded one to one and in order.
 * @param signal - Errors the stream with its reason and closes the source.
 * @returns A stream of the iterator's values.
 */
export function iteratorToPacedStream<T>(
  iterator: AsyncGenerator<T>,
  signal?: AbortSignal,
): ReadableStream<T> {
  const canPaint = typeof window !== "undefined";
  let lastYield = performance.now();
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
        void iterator.return(undefined);
      };
      signal.addEventListener("abort", onAbort);
    },
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) {
          stopListening();
          return controller.close();
        }
        controller.enqueue(value);
        if (canPaint && performance.now() - lastYield >= WORK_PER_FRAME_MS) {
          await yieldUntilPainted();
          lastYield = performance.now();
        }
      } catch (error) {
        stopListening();
        controller.error(error);
      }
    },
    async cancel() {
      stopListening();
      await iterator.return(undefined);
    },
  });
}
