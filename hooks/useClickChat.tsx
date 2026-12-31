import { useCallback } from "react";
import { useRouter } from "next/navigation";
import type { Conversation } from "@/types/Chat";
import useIsMobile from "./useIsMobile";

const useClickChat = () => {
  const { push } = useRouter();
  const isMobile = useIsMobile();

  const handleClick = useCallback(
    (conversation: Conversation, toggleModal: () => void) => {
      if (isMobile) toggleModal();
      push(`/sessions/${conversation.sessionId}/chats/${conversation.id}`);
    },
    [isMobile, push],
  );

  return {
    handleClick,
  };
};

export default useClickChat;
