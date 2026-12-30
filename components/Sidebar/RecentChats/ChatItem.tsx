import {
  memo,
  useCallback,
  useEffect,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import { MoreHorizontal, Pencil, Trash2, Check } from "lucide-react";
import type { Conversation } from "@/types/Chat";
import { cn } from "@/lib/utils";
import { getChatDisplayInfo } from "@/lib/chat/getChatDisplayInfo";
import { getChatRoomId } from "@/lib/chat/getChatRoomId";
import OptimisticChatCreator from "./OptimisticChatCreator";

type ChatItemProps = {
  chatRoom: Conversation;
  isMobile: boolean;
  isMenuOpen: boolean;
  isActive?: boolean;
  isSelected?: boolean;
  isSelectionMode?: boolean;
  menuRef: RefObject<HTMLDivElement | null> | null;
  registerButton: (roomId: string, element: HTMLButtonElement | null) => void;
  onChatClick: (chatRoom: Conversation) => void;
  onSelect: (roomId: string, isShiftKey: boolean) => void;
  onMenuToggle: (roomId: string) => void;
  onOpenModal: (type: "rename" | "delete", chatRoom: Conversation) => void;
};

const ChatItem = ({
  chatRoom,
  isMobile,
  isMenuOpen,
  isActive = false,
  isSelected = false,
  isSelectionMode = false,
  menuRef,
  registerButton,
  onChatClick,
  onSelect,
  onMenuToggle,
  onOpenModal,
}: ChatItemProps) => {
  const roomId = getChatRoomId(chatRoom);
  // Kept in the row so a pointer moving over the list renders only the rows it
  // enters and leaves.
  const [isHovered, setIsHovered] = useState(false);
  const [displayName, setDisplayName] = useState(
    getChatDisplayInfo(chatRoom).displayName,
  );

  useEffect(() => {
    setDisplayName(getChatDisplayInfo(chatRoom).displayName);
  }, [chatRoom]);

  const showOptions = isMobile || isHovered || isActive;
  const isOptimisticChatItem =
    Array.isArray(chatRoom.memories) &&
    chatRoom.memories.some((memory) => {
      const content = memory?.content as unknown;
      if (!content || typeof content !== "object") {
        return false;
      }

      return (
        "optimistic" in (content as Record<string, unknown>) &&
        (content as { optimistic?: unknown }).optimistic === true
      );
    });

  const buttonRef = useCallback(
    (element: HTMLButtonElement | null) => registerButton(roomId, element),
    [registerButton, roomId],
  );

  const handleClick = (event: MouseEvent) => {
    if (event.shiftKey || isSelectionMode) {
      onSelect(roomId, event.shiftKey);
      return;
    }
    onChatClick(chatRoom);
  };

  const displayText =
    typeof displayName === "string" && displayName.trim().length > 0
      ? displayName
      : "Untitled Chat";

  return (
    <div
      className={`flex gap-1.5 items-center w-full py-[6px] px-3 rounded-lg transition-all duration-150 relative ${
        isSelected
          ? "bg-primary/20 dark:bg-primary/30 border border-primary/30 dark:border-primary/40"
          : isActive
            ? "bg-primary/10 "
            : "hover:bg-muted dark:hover:bg-dark-bg-tertiary"
      }`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {isOptimisticChatItem && (
        <OptimisticChatCreator
          chatRoom={chatRoom}
          setDisplayName={setDisplayName}
        />
      )}
      {isSelectionMode && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onSelect(roomId, event.shiftKey);
          }}
          className={cn(
            "shrink-0 w-4 h-4 rounded border-2 transition-all duration-150 flex items-center justify-center cursor-pointer",
            isSelected
              ? "bg-primary border-primary"
              : "border-border hover:border-primary/50",
          )}
          aria-label="Select chat"
        >
          {isSelected && (
            <Check size={12} className="text-white" strokeWidth={3} />
          )}
        </button>
      )}

      <button
        className="flex-grow text-left truncate min-w-0 cursor-pointer"
        type="button"
        onClick={handleClick}
      >
        <p
          className={`text-sm truncate dark:text-muted-foreground ${isActive ? "font-medium" : ""}`}
        >
          {displayText}
        </p>
      </button>

      {!isSelectionMode && (
        <button
          ref={buttonRef}
          className={cn(
            `shrink-0 p-1 text-muted-foreground hover:text-foreground dark:hover:text-muted-foreground transition-colors duration-150 cursor-pointer ${
              showOptions ? "opacity-100" : "opacity-0"
            }`,
            {
              "opacity-50 pointer-events-none": isOptimisticChatItem,
            },
          )}
          onClick={(event) => {
            event.stopPropagation();
            onMenuToggle(roomId);
          }}
          type="button"
          aria-label="Chat options"
        >
          <MoreHorizontal size={16} />
        </button>
      )}

      {isMenuOpen && (
        <div
          ref={menuRef}
          className="absolute right-2 top-full mt-1 bg-card shadow-lg rounded-md py-1 z-10 w-32 border border-border "
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onMenuToggle(roomId);
            }
          }}
          tabIndex={-1}
          role="menu"
        >
          <button
            type="button"
            className="w-full text-left px-3 py-2 hover:bg-muted dark:hover:bg-dark-bg-tertiary text-sm dark:text-muted-foreground flex items-center gap-2 transition-colors cursor-pointer"
            onClick={() => onOpenModal("rename", chatRoom)}
            role="menuitem"
          >
            <Pencil size={14} className="text-muted-foreground" />
            <span>Rename</span>
          </button>
          <button
            type="button"
            className="w-full text-left px-3 py-2 hover:bg-red-50 dark:hover:bg-red-900/30 text-sm text-red-500 dark:text-red-400 flex items-center gap-2 transition-colors cursor-pointer"
            onClick={() => onOpenModal("delete", chatRoom)}
            role="menuitem"
          >
            <Trash2 size={14} className="text-red-500 dark:text-red-400" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
};

export default memo(ChatItem);
