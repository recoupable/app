import type { UIMessage } from "ai";
import {
  normalizeUIMessageStreamParts,
  WorkflowChatTransport,
} from "@workflow/ai";
import { iteratorToPacedStream } from "./iteratorToPacedStream";

/**
 * `WorkflowChatTransport` with its per-chunk `setTimeout(0)` replaced by a time
 * budget. Reopening a running chat replays from chunk 0, so that pause alone
 * cost about 5 ms for every chunk already written.
 *
 * Only the last step differs. Requests, chunk counting, reconnects and finish
 * handling still run in the package's own generators. Those are private in its
 * types and the package offers no option for the pause, hence the bracket
 * access; the dependency is pinned, and the transport tests fail if they move.
 */
export class PacedWorkflowChatTransport<
  UI_MESSAGE extends UIMessage,
> extends WorkflowChatTransport<UI_MESSAGE> {
  override async sendMessages(
    options: Parameters<WorkflowChatTransport<UI_MESSAGE>["sendMessages"]>[0],
  ) {
    return iteratorToPacedStream(
      normalizeUIMessageStreamParts(this["sendMessagesIterator"](options)),
      options.abortSignal,
    );
  }

  override async reconnectToStream(
    options: Parameters<
      WorkflowChatTransport<UI_MESSAGE>["reconnectToStream"]
    >[0],
  ) {
    return iteratorToPacedStream(
      normalizeUIMessageStreamParts(this["reconnectToStreamIterator"](options)),
      options.abortSignal,
    );
  }
}
