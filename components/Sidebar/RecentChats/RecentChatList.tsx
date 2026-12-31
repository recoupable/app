import { memo, useReducer } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Conversation } from "@/types/Chat";
import ChatItem from "./ChatItem";
import type { MutableRefObject } from "react";
import { getChatRoomId } from "@/lib/chat/getChatRoomId";

interface RecentChatListProps {
  conversations: Conversation[];
  isMobile: boolean;
  openMenuId: string | null;
  activeChatId: string | null;
  selectedChatIds: Set<string>;
  isSelectionMode: boolean;
  menuRef: MutableRefObject<HTMLDivElement | null>;
  setButtonRef: (roomId: string, element: HTMLButtonElement | null) => void;
  handleChatClick: (chatRoom: Conversation) => void;
  handleChatSelection: (chatId: string, isShiftKey: boolean) => void;
  toggleMenu: (roomId: string) => void;
  openModal: (type: "rename" | "delete", chatRoom: Conversation) => void;
}

const RecentChatList = ({
  conversations,
  isMobile,
  openMenuId,
  activeChatId,
  selectedChatIds,
  isSelectionMode,
  menuRef,
  setButtonRef,
  handleChatClick,
  handleChatSelection,
  toggleMenu,
  openModal,
}: RecentChatListProps) => {
  // After a removed row fades out, AnimatePresence can keep an old copy of the
  // list and show it on the next click. Rendering again replaces that copy.
  const [, renderAgain] = useReducer((count: number) => count + 1, 0);

  return (
    <AnimatePresence initial={false} onExitComplete={renderAgain}>
      {conversations.map((chatRoom) => {
        const roomId = getChatRoomId(chatRoom);

        return (
          <motion.div
            key={roomId}
            layout="position"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{
              type: "spring",
              stiffness: 500,
              damping: 30,
              mass: 0.5,
            }}
          >
            <ChatItem
              chatRoom={chatRoom}
              isMobile={isMobile}
              isMenuOpen={openMenuId === roomId}
              isActive={roomId === activeChatId}
              isSelected={selectedChatIds.has(roomId)}
              isSelectionMode={isSelectionMode}
              menuRef={openMenuId === roomId ? menuRef : null}
              setButtonRef={setButtonRef}
              onChatClick={handleChatClick}
              onSelect={handleChatSelection}
              onMenuToggle={toggleMenu}
              onOpenModal={openModal}
            />
          </motion.div>
        );
      })}
    </AnimatePresence>
  );
};

export default memo(RecentChatList);
