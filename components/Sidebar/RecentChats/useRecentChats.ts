import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useParams } from "next/navigation";
import useClickChat from "@/hooks/useClickChat";
import { useConversationsProvider } from "@/providers/ConversationsProvider";
import { useMobileDetection } from "@/hooks/useMobileDetection";
import { useOutsideClick } from "@/hooks/useOutsideClick";
import type { Conversation } from "@/types/Chat";
import { getChatRoomId } from "@/lib/chat/getChatRoomId";

interface UseRecentChatsParams {
  toggleModal: () => void;
}

export const useRecentChats = ({ toggleModal }: UseRecentChatsParams) => {
  const { conversations, isLoading, isFetching, refetchConversations } =
    useConversationsProvider();
  const { handleClick } = useClickChat();
  const isMobile = useMobileDetection();
  const params = useParams();

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(
    typeof params?.chatId === "string" ? params.chatId : null,
  );

  useEffect(() => {
    const updateActiveChatId = () => {
      const match = window.location.pathname.match(
        /\/sessions\/[^/]+\/chats\/([^/]+)/,
      );

      if (match?.[1]) {
        setActiveChatId(match[1]);
        return;
      }

      setActiveChatId(
        typeof params?.chatId === "string" ? params.chatId : null,
      );
    };

    updateActiveChatId();
  }, [params, conversations]);

  const [modalState, setModalState] = useState<{
    type: "rename" | "delete" | null;
    chatRoom: Conversation | null;
    chatRooms?: Conversation[];
  }>({ type: null, chatRoom: null });

  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(
    new Set(),
  );
  const lastClickedIdRef = useRef<string | null>(null);

  // Row callbacks read the newest values from here, so they keep one identity
  // and memoised rows are not re-rendered when the list or its parent changes.
  // A layout effect, so a click right after a change never sees the old list.
  const latestRef = useRef({ conversations, handleClick, toggleModal });
  useLayoutEffect(() => {
    latestRef.current = { conversations, handleClick, toggleModal };
  }, [conversations, handleClick, toggleModal]);

  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const registerButton = useCallback(
    (roomId: string, element: HTMLButtonElement | null) => {
      buttonRefs.current[roomId] = element;
    },
    [],
  );

  useOutsideClick({
    menuRef,
    buttonRefs,
    isOpen: !!openMenuId,
    onClose: () => setOpenMenuId(null),
  });

  const openModal = useCallback(
    (type: "rename" | "delete", chatRoom: Conversation) => {
      setModalState({ type, chatRoom });
      setOpenMenuId(null);
    },
    [],
  );

  const closeModal = () => {
    setModalState({ type: null, chatRoom: null });
    setSelectedChatIds(new Set());
  };

  const handleApiAction = async () => {
    try {
      await refetchConversations();
      setSelectedChatIds(new Set());
    } catch (error) {
      console.error(
        `Error refreshing conversations after ${modalState.type}:`,
        error,
      );
    }
  };

  const handleChatSelection = useCallback(
    (chatId: string, isShiftKey: boolean) => {
      const { conversations } = latestRef.current;
      const lastClickedId = lastClickedIdRef.current;

      setSelectedChatIds((prev) => {
        const newSelection = new Set(prev);

        if (isShiftKey && lastClickedId) {
          const chatIds = conversations.map(getChatRoomId);
          const lastIndex = chatIds.indexOf(lastClickedId);
          const currentIndex = chatIds.indexOf(chatId);

          if (lastIndex !== -1 && currentIndex !== -1) {
            const start = Math.min(lastIndex, currentIndex);
            const end = Math.max(lastIndex, currentIndex);

            for (let i = start; i <= end; i++) {
              newSelection.add(chatIds[i]);
            }
          }
        } else if (newSelection.has(chatId)) {
          newSelection.delete(chatId);
        } else {
          newSelection.add(chatId);
        }

        return newSelection;
      });

      lastClickedIdRef.current = chatId;
    },
    [],
  );

  const handleBulkDelete = () => {
    const chatsToDelete = conversations.filter((chat) =>
      selectedChatIds.has(getChatRoomId(chat)),
    );

    if (chatsToDelete.length === 0) {
      return;
    }

    setModalState({
      type: "delete",
      chatRoom: null,
      chatRooms: chatsToDelete,
    });
    setOpenMenuId(null);
  };

  const clearSelection = () => setSelectedChatIds(new Set());

  const handleChatClick = useCallback((chatRoom: Conversation) => {
    const { handleClick, toggleModal } = latestRef.current;
    handleClick(chatRoom, toggleModal);
  }, []);

  const toggleMenu = useCallback((roomId: string) => {
    setOpenMenuId((current) => (current === roomId ? null : roomId));
  }, []);

  const isSelectionMode = selectedChatIds.size > 0;
  const isRenameModalOpen = modalState.type === "rename";
  const isDeleteModalOpen = modalState.type === "delete";

  return {
    conversations,
    isLoading,
    openMenuId,
    toggleMenu,
    isMobile,
    activeChatId,
    selectedChatIds,
    isSelectionMode,
    menuRef,
    registerButton,
    isRenameModalOpen,
    isDeleteModalOpen,
    modalState,
    handleChatSelection,
    handleBulkDelete,
    handleChatClick,
    openModal,
    closeModal,
    clearSelection,
    handleApiAction,
    isFetching,
  };
};
