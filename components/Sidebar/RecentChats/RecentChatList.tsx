import { useMemo, useState, type RefObject } from "react";
import { AnimatePresence } from "framer-motion";
import type { Conversation } from "@/types/Chat";
import RecentChatRow from "./RecentChatRow";
import { getChatRoomId } from "@/lib/chat/getChatRoomId";

interface RecentChatListProps {
  conversations: Conversation[];
  isMobile: boolean;
  openMenuId: string | null;
  activeChatId: string | null;
  selectedChatIds: Set<string>;
  isSelectionMode: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  registerButton: (roomId: string, element: HTMLButtonElement | null) => void;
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
  registerButton,
  handleChatClick,
  handleChatSelection,
  toggleMenu,
  openModal,
}: RecentChatListProps) => {
  // Rows move when the list changes and again when a removed row has faded out.
  const [finishedExits, setFinishedExits] = useState(0);
  const layoutDependency = useMemo(
    () => ({ conversations, finishedExits }),
    [conversations, finishedExits],
  );

  return (
    <AnimatePresence
      initial={false}
      presenceAffectsLayout={false}
      onExitComplete={() => setFinishedExits((count) => count + 1)}
    >
      {conversations.map((chatRoom) => {
        const roomId = getChatRoomId(chatRoom);
        const isMenuOpen = openMenuId === roomId;

        return (
          <RecentChatRow
            key={roomId}
            layoutDependency={layoutDependency}
            chatRoom={chatRoom}
            isMobile={isMobile}
            isMenuOpen={isMenuOpen}
            isActive={roomId === activeChatId}
            isSelected={selectedChatIds.has(roomId)}
            isSelectionMode={isSelectionMode}
            menuRef={isMenuOpen ? menuRef : null}
            registerButton={registerButton}
            onChatClick={handleChatClick}
            onSelect={handleChatSelection}
            onMenuToggle={toggleMenu}
            onOpenModal={openModal}
          />
        );
      })}
    </AnimatePresence>
  );
};

export default RecentChatList;
