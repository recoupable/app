// @vitest-environment jsdom
import { createRef, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import type { Conversation } from "@/types/Chat";
import RecentChatList from "../RecentChatList";

// framer-motion keeps the clock it finds on import, so fake it before that.
vi.hoisted(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
      "Date",
    ],
  });
});
vi.mock("@/hooks/useCreateChat", () => ({ default: () => ({}) }));

const chats: Conversation[] = [0, 1, 2, 3].map((index) => ({
  id: `c${index}`,
  topic: `Chat ${index}`,
  sessionId: `s${index}`,
  account_id: "user",
  updated_at: "2026-01-01T00:00:00.000Z",
}));
const nothingSelected = new Set<string>();
const menuRef = createRef<HTMLDivElement | null>();
const ignore = () => {};

const Host = ({ conversations }: { conversations: Conversation[] }) => {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  return (
    <RecentChatList
      conversations={conversations}
      isMobile={false}
      openMenuId={openMenuId}
      activeChatId={null}
      selectedChatIds={nothingSelected}
      isSelectionMode={false}
      menuRef={menuRef}
      setButtonRef={ignore}
      handleChatClick={ignore}
      handleChatSelection={ignore}
      toggleMenu={setOpenMenuId}
      openModal={ignore}
    />
  );
};

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const row = (index: number) =>
  screen.getByText(`Chat ${index}`).closest("div") as HTMLElement;
const openMenu = (index: number) =>
  fireEvent.click(within(row(index)).getByLabelText("Chat options"));

afterEach(cleanup);
afterAll(() => {
  vi.useRealTimers();
});

it("opens the right menu after a removed row has faded out", async () => {
  const view = render(<Host conversations={chats} />);
  await wait(500);
  view.rerender(<Host conversations={chats.slice(1)} />);
  await wait(200);
  openMenu(1);
  await wait(150);
  expect(screen.queryByText("Chat 0")).toBeNull();

  // framer-motion reports the same exit again shortly after the row is gone.
  fireEvent.mouseEnter(row(2));
  await wait(1000);
  openMenu(3);
  await wait(50);
  expect(within(row(3)).queryByRole("menu")).not.toBeNull();
  expect(within(row(1)).queryByRole("menu")).toBeNull();
});
