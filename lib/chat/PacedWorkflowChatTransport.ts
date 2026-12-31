import type { UIMessage } from "ai";
import {
  normalizeUIMessageStreamParts,
  WorkflowChatTransport,
} from "@workflow/ai";
import { iteratorToPacedStream } from "./iteratorToPacedStream";

/**
 * `WorkflowChatTransport` that replays a running chat without its per-chunk
 * `setTimeout(0)`. Reopening such a chat reads from chunk 0, so that pause
 * alone cost about 5 ms for every chunk already written.
 *
 * Only `reconnectToStream` differs, and only in its last step: requests, chunk
 * counting, reconnects and finish handling still run in the package's own
 * generator. Sending a message is not touched.
 *
 * That generator is private and the package has no public way to skip the
 * pause. If a later version changes its shape, this uses the package's public
 * method: slower, but the same behavior. The shape is checked without calling
 * it, because a call that was not lazy would send a second request.
 */
export class PacedWorkflowChatTransport<
  UI_MESSAGE extends UIMessage,
> extends WorkflowChatTransport<UI_MESSAGE> {
  override async reconnectToStream(
    options: Parameters<
      WorkflowChatTransport<UI_MESSAGE>["reconnectToStream"]
    >[0],
  ) {
    const generator: unknown = this["reconnectToStreamIterator"];
    if (
      Object.prototype.toString.call(generator) !==
      "[object AsyncGeneratorFunction]"
    )
      return super.reconnectToStream(options);
    return iteratorToPacedStream(
      normalizeUIMessageStreamParts(this["reconnectToStreamIterator"](options)),
      options.abortSignal,
    );
  }
}
