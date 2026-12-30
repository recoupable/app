import { UIMessage, ChatStatus } from "ai";
import { memo, useState } from "react";
import { MessageParts } from "./MessageParts";
import MessageFrame from "./MessageFrame";
import type { ChatSnapshotBinding } from "@/lib/intelligent-ui/chat/createSnapshotConsumer";

const Message = ({
  message,
  status,
  reload,
  isOwnStream,
  intelligentUI,
}: {
  message: UIMessage;
  /** Injected when rendered outside a VercelChatProvider (onboarding pre-run). */
  status?: ChatStatus;
  reload?: () => void;
  /** Set by the conversation; see `MessageParts`. */
  isOwnStream?: boolean;
  intelligentUI?: ChatSnapshotBinding;
  /** Unused in render: a new value tells `memo` the snapshot ledger moved. */
  snapshotKey?: string;
}) => {
  const [mode, setMode] = useState<"view" | "edit">("view");

  return (
    <MessageFrame
      role={message.role as "user" | "assistant"}
      fullWidth={mode === "edit"}
    >
      <div className="min-w-0 flex-1">
        <MessageParts
          message={message}
          mode={mode}
          setMode={setMode}
          status={status}
          reload={reload}
          isOwnStream={isOwnStream}
          intelligentUI={intelligentUI}
        />
      </div>
    </MessageFrame>
  );
};

// Every stream update and keystroke re-renders the conversation. The AI SDK
// replaces the object of a message it changes, so identical props mean
// identical output and settled messages can be skipped.
export default memo(Message);
