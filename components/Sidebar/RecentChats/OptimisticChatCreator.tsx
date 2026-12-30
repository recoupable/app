import type { Conversation } from "@/types/Chat";
import useCreateChat from "@/hooks/useCreateChat";

interface OptimisticChatCreatorProps {
  chatRoom: Conversation;
  setDisplayName: (displayName: string) => void;
}

/**
 * Saves a chat that exists only in the sidebar so far. `useCreateChat` reads
 * several contexts, so it is mounted for pending chats only: otherwise every
 * saved row would re-render whenever the chat list starts or stops fetching.
 */
const OptimisticChatCreator = ({
  chatRoom,
  setDisplayName,
}: OptimisticChatCreatorProps) => {
  useCreateChat({ isOptimisticChatItem: true, chatRoom, setDisplayName });
  return null;
};

export default OptimisticChatCreator;
