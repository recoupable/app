/** Leaves about half of a 60 Hz frame for React and paint. */
const WORK_BUDGET_MS = 8;

/**
 * One macrotask turn. Chrome clamps chained `setTimeout(0)` to about 4 ms, and
 * to about a second in a hidden tab; a message task has neither limit.
 */
const yieldToBrowser = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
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

  return new ReadableStream<T>({
    start(controller) {
      if (!signal) return;
      const fail = () =>
        controller.error(signal.reason || new Error("Aborted"));
      if (signal.aborted) return fail();
      onAbort = () => {
        fail();
        void iterator.return(undefined);
      };
      signal.addEventListener("abort", onAbort);
    },
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) return controller.close();
        controller.enqueue(value);
        if (canPaint && performance.now() - lastYield >= WORK_BUDGET_MS) {
          await yieldToBrowser();
          lastYield = performance.now();
        }
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      await iterator.return(undefined);
    },
  });
}
