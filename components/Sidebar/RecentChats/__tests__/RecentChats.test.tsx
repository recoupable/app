// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/types/Chat";
import RecentChats from "../RecentChats";

const state = vi.hoisted(() => ({
  conversations: [] as unknown[],
  params: {} as Record<string, string>,
  rowRenders: 0,
  push: vi.fn(),
  refetch: vi.fn(),
  deleteChat: vi.fn(),
  updateChat: vi.fn(),
  getAccessToken: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
  useParams: () => state.params,
}));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({ userData: { id: "user" } }),
}));
vi.mock("@/providers/ArtistProvider", () => ({
  useArtistProvider: () => ({ selectedArtist: { account_id: "artist" } }),
}));
vi.mock("@/providers/ConversationsProvider", () => ({
  useConversationsProvider: () => ({
    conversations: state.conversations,
    isLoading: false,
    isFetching: false,
    refetchConversations: state.refetch,
  }),
}));
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({ getAccessToken: state.getAccessToken }),
}));
vi.mock("@/hooks/useDeleteChat", () => ({
  useDeleteChat: () => ({ deleteChat: state.deleteChat, isDeleting: false }),
}));
vi.mock("@/lib/chats/updateChat", () => ({ updateChat: state.updateChat }));
vi.mock("lucide-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lucide-react")>()),
  // Drawn once per row, so it counts row renders.
  MoreHorizontal: () => {
    state.rowRenders += 1;
    return null;
  },
}));

const makeChats = (count: number): Conversation[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    topic: `Chat ${index}`,
    sessionId: `s${index}`,
    account_id: "user",
    updated_at: "2026-01-01T00:00:00.000Z",
  }));

const toggleModal = vi.fn();
const chat = (index: number) =>
  screen.getByRole("button", { name: `Chat ${index}` });
const row = (index: number) => chat(index).parentElement as HTMLElement;
const options = (index: number) =>
  within(row(index)).getByRole("button", { name: "Chat options" });
const isShown = (element: HTMLElement) =>
  element.classList.contains("opacity-100");
const isSelected = (index: number) =>
  row(index).classList.contains("bg-primary/20");
const selectedIndexes = (count: number) =>
  Array.from({ length: count }, (_, index) => index).filter(isSelected);

const setViewport = (width: number) => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  window.matchMedia = ((query: string) => ({
    matches: width <= 768,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  vi.clearAllMocks();
  state.conversations = makeChats(6);
  state.params = {};
  state.getAccessToken.mockResolvedValue("token");
  state.refetch.mockResolvedValue(undefined);
  state.deleteChat.mockResolvedValue(undefined);
  state.updateChat.mockResolvedValue(undefined);
  setViewport(1280);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RecentChats", () => {
  it("shows a chat's options only while that chat is hovered", () => {
    render(<RecentChats toggleModal={toggleModal} />);
    expect(isShown(options(2))).toBe(false);

    fireEvent.mouseEnter(row(2));
    expect(isShown(options(2))).toBe(true);
    expect(isShown(options(3))).toBe(false);

    fireEvent.mouseLeave(row(2));
    fireEvent.mouseEnter(row(3));
    expect(isShown(options(2))).toBe(false);
    expect(isShown(options(3))).toBe(true);
  });

  it("always shows options on mobile and closes the menu when a chat opens", () => {
    setViewport(390);
    render(<RecentChats toggleModal={toggleModal} />);
    expect(isShown(options(4))).toBe(true);

    fireEvent.click(chat(4));
    expect(state.push).toHaveBeenCalledWith("/sessions/s4/chats/c4");
    expect(toggleModal).toHaveBeenCalledTimes(1);
  });

  it("marks the active chat and moves the mark after navigation", () => {
    state.params = { chatId: "c1" };
    const view = render(<RecentChats toggleModal={toggleModal} />);
    expect(isShown(options(1))).toBe(true);
    expect(row(1).classList.contains("bg-primary/10")).toBe(true);

    state.params = { chatId: "c5" };
    view.rerender(<RecentChats toggleModal={toggleModal} />);
    expect(row(1).classList.contains("bg-primary/10")).toBe(false);
    expect(row(5).classList.contains("bg-primary/10")).toBe(true);
  });

  it("selects a range with Shift, toggles single chats and cancels", () => {
    render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(chat(1), { shiftKey: true });
    expect(selectedIndexes(6)).toEqual([1]);

    fireEvent.click(chat(4), { shiftKey: true });
    expect(selectedIndexes(6)).toEqual([1, 2, 3, 4]);

    fireEvent.click(chat(2));
    expect(selectedIndexes(6)).toEqual([1, 3, 4]);
    expect(state.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(selectedIndexes(6)).toEqual([]);
  });

  it("uses the latest list order for a range after a refetch", () => {
    const view = render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(chat(0), { shiftKey: true });

    const [first, second, third, ...rest] = makeChats(6);
    state.conversations = [second, first, third, ...rest];
    view.rerender(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(chat(2), { shiftKey: true });
    expect(selectedIndexes(6)).toEqual([0, 2]);
  });

  it("uses the new order for a click that lands as the list changes", async () => {
    let showNewOrder = () => {};
    const Host = () => {
      const [, setVersion] = React.useState(0);
      showNewOrder = () => setVersion((version) => version + 1);
      return <RecentChats toggleModal={toggleModal} />;
    };
    render(<Host />);
    fireEvent.click(chat(1), { shiftKey: true });
    const [c0, c1, c2, c3, c4, c5] = makeChats(6);
    state.conversations = [c5, c3, c1, c0, c2, c4];

    // Outside `act`, React runs passive effects in a later task, as it does in
    // a browser. The observer clicks after the new rows appear but before that.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        fireEvent.click(chat(4), { shiftKey: true });
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      showNewOrder();
    });
    vi.unstubAllGlobals();

    await waitFor(() => expect(selectedIndexes(6)).toEqual([0, 1, 2, 4]));
  });

  it("deletes every selected chat, including the last of a long list", async () => {
    state.conversations = makeChats(300);
    render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(chat(297), { shiftKey: true });
    fireEvent.click(chat(299), { shiftKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("3 chats");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(state.refetch).toHaveBeenCalledTimes(1));
    expect(state.deleteChat.mock.calls.map(([call]) => call.sessionId)).toEqual(
      ["s297", "s298", "s299"],
    );
  });

  it("deletes one chat from its menu and removes its row", async () => {
    const view = render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(options(3));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.queryByRole("menu")).toBeNull();

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.deleteChat).toHaveBeenCalledWith({ sessionId: "s3" });

    state.conversations = makeChats(6).filter(({ id }) => id !== "c3");
    view.rerender(<RecentChats toggleModal={toggleModal} />);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Chat 3" })).toBeNull(),
    );
  });

  it("renames a chat and shows its new name", async () => {
    const view = render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(options(2));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Tour plan" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.updateChat).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: "c2", title: "Tour plan" }),
    );

    state.conversations = makeChats(6).map((item) =>
      item.id === "c2" ? { ...item, topic: "Tour plan" } : item,
    );
    view.rerender(<RecentChats toggleModal={toggleModal} />);
    expect(screen.getByRole("button", { name: "Tour plan" })).toBeDefined();
  });

  it("closes the options menu with Escape and with an outside click", () => {
    render(<RecentChats toggleModal={toggleModal} />);
    fireEvent.click(options(0));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(options(0));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("creates an optimistic chat once and locks its options meanwhile", async () => {
    const request = vi.fn(async () => ({
      json: async () => ({
        status: "success",
        chat: { id: "c0", topic: "New" },
      }),
    }));
    vi.stubGlobal("fetch", request);
    const [first, ...rest] = makeChats(3);
    state.conversations = [
      {
        ...first,
        memories: [
          {
            id: "m",
            room_id: "c0",
            created_at: first.updated_at,
            content: { optimistic: true, parts: [{ text: "Hello" }] },
          },
        ],
      },
      ...rest,
    ];
    render(<RecentChats toggleModal={toggleModal} />);
    expect(options(0).classList.contains("pointer-events-none")).toBe(true);
    await waitFor(() => expect(state.refetch).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "New" })).toBeDefined();
    vi.unstubAllGlobals();
  });

  it("renders at most the rows a pointer or key touches, and measures none", async () => {
    state.conversations = makeChats(200);
    const view = render(<RecentChats toggleModal={toggleModal} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const measure = vi.spyOn(Element.prototype, "getBoundingClientRect");

    const countRows = async (action: () => void) => {
      state.rowRenders = 0;
      action();
      await act(async () => {});
      return state.rowRenders;
    };

    expect(await countRows(() => fireEvent.mouseEnter(row(5)))).toBe(1);
    expect(
      await countRows(() => {
        fireEvent.mouseLeave(row(5));
        fireEvent.mouseEnter(row(6));
      }),
    ).toBe(2);
    expect(
      await countRows(() => {
        fireEvent.keyDown(window, { key: "Shift" });
        fireEvent.keyUp(window, { key: "Shift" });
      }),
    ).toBe(0);
    // A refetch that returns the same chats keeps the same array.
    expect(
      await countRows(() =>
        view.rerender(<RecentChats toggleModal={() => {}} />),
      ),
    ).toBe(0);
    expect(await countRows(() => fireEvent.click(options(6)))).toBe(1);
    expect(measure).not.toHaveBeenCalled();
  });
});
