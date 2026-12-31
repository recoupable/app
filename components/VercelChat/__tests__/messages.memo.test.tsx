// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ChatStatus, UIMessage } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Messages } from "../messages";
import { VercelChatContext } from "@/providers/VercelChatProvider";
import {
  createSnapshotConsumer,
  type ChatSnapshotBinding,
} from "@/lib/intelligent-ui/chat/createSnapshotConsumer";
import {
  chatSnapshotPart,
  hostScope,
} from "@/lib/intelligent-ui/transport/__tests__/chatSnapshotFixture";

const renders = vi.hoisted(() => ({ parts: [] as unknown[] }));

vi.mock("@/providers/VercelChatProvider", async () => {
  const { createContext, useContext } = await import("react");
  const VercelChatContext = createContext(undefined);
  return {
    VercelChatContext,
    useVercelChatContext: () => useContext(VercelChatContext),
  };
});
// Called once per MessageParts render, however that render was triggered.
vi.mock("@/lib/chat/collapseTodoParts", () => ({
  collapseTodoParts: (parts: unknown[]) => {
    renders.parts.push(parts);
    return parts;
  },
}));
vi.mock("@/components/ai-elements/conversation", () => ({
  Conversation: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  ConversationContent: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  ConversationScrollButton: () => null,
}));
vi.mock("@/components/ai-elements/response", () => ({
  Response: ({ children }: React.PropsWithChildren) => <p>{children}</p>,
}));
vi.mock("@/components/IntelligentUI/ChatSnapshot", () => ({
  default: ({ surface }: { surface: { revision: number } }) => (
    <p>Live surface revision {surface.revision}</p>
  ),
}));

const user = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
const assistant = (id: string, text: string): UIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text }],
});
const history = (turns: number) =>
  Array.from({ length: turns }, (_, i) => [
    user(`u${i}`, `Question ${i}`),
    assistant(`a${i}`, `Answer ${i}`),
  ]).flat();

type Context = {
  messages: UIMessage[];
  status: ChatStatus;
  reload?: () => void;
  input?: string;
  intelligentUI?: ChatSnapshotBinding;
};

function mount(initial: Context) {
  const element = (value: Context) => (
    <VercelChatContext.Provider
      value={
        { workspaceStatus: "ready", ...value } as unknown as React.ContextType<
          typeof VercelChatContext
        >
      }
    >
      <Messages />
    </VercelChatContext.Provider>
  );
  let value = initial;
  const view = render(element(value));
  return {
    ...view,
    /** Rebuilds the context value, as the provider does on every render. */
    update: (next: Partial<Context> = {}) => {
      value = { ...value, ...next };
      view.rerender(element(value));
    },
  };
}
const renderCount = (message: UIMessage) =>
  renders.parts.filter((parts) => parts === message.parts).length;

beforeEach(() => {
  renders.parts = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it("renders only the changing message while an answer streams and the user types", () => {
  const settled = history(20);
  const chat = mount({
    messages: [...settled, assistant("live", "S")],
    status: "streaming",
  });
  renders.parts = [];

  for (let i = 1; i <= 10; i++) {
    chat.update({
      messages: [...settled, assistant("live", "S".repeat(i + 1))],
    });
    chat.update({ input: "x".repeat(i) });
  }

  expect(screen.getByText("S".repeat(11))).toBeTruthy();
  expect(settled.map(renderCount)).toEqual(settled.map(() => 0));
  // The last message always renders: once per chunk and once per keystroke.
  expect(renders.parts).toHaveLength(20);
});

it("shows a change the SDK makes to the last message without replacing it", () => {
  const live = assistant("live", "First");
  const chat = mount({ messages: [...history(1), live], status: "streaming" });
  live.parts.push({ type: "text", text: "Added in place" });
  chat.update();
  expect(screen.getByText("Added in place")).toBeTruthy();
});

it("hides Retry on every answer while streaming and restores it when the stream ends", () => {
  const chat = mount({ messages: history(2), status: "ready" });
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
  chat.update({ status: "submitted" });
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
  chat.update({ status: "streaming" });
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  chat.update({ status: "ready" });
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
  chat.update({ status: "error" });
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
});

it("retries with the current handler even when the message did not render again", () => {
  const stale = vi.fn();
  const current = vi.fn();
  const messages = history(2);
  const chat = mount({ messages, status: "ready", reload: stale });
  renders.parts = [];
  chat.update({ reload: current });
  fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);
  expect(renderCount(messages[1])).toBe(0);
  expect(stale).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledExactlyOnceWith();
});

it("shows a tool as running only in the message that owns the stream", () => {
  const tool = (id: string): UIMessage => ({
    id,
    role: "assistant",
    parts: [
      {
        type: "tool-bash",
        toolCallId: `call-${id}`,
        state: "input-available",
        input: { command: `run ${id}` },
      } as UIMessage["parts"][number],
    ],
  });
  const stopped = tool("stopped");
  const chat = mount({ messages: [stopped], status: "streaming" });
  // The in-flight placeholder shares this test id and always comes last.
  const frame = (index: number) =>
    screen.getAllByTestId("message-assistant")[index].innerHTML;
  const running = frame(0);
  chat.update({ messages: [stopped, user("next", "Next")] });
  const interrupted = frame(0);
  expect(interrupted).not.toBe(running);

  chat.update({ messages: [stopped, user("next", "Next"), tool("live")] });
  expect(frame(0)).toBe(interrupted);
  expect(frame(1)).toBe(running.replaceAll("stopped", "live"));
});

it("replaces the visible conversation when the chat changes", () => {
  const chat = mount({ messages: history(2), status: "ready" });
  chat.update({
    messages: [user("u0", "Other question"), assistant("b0", "Other answer")],
  });
  expect(screen.getByText("Other question")).toBeTruthy();
  expect(screen.getByText("Other answer")).toBeTruthy();
  expect(screen.queryByText(/^(Question|Answer) \d$/)).toBeNull();
});

it("follows the snapshot ledger, which changes without replacing the message", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_RECOUP_INTELLIGENT_UI_CHAT", "true");
  const consumer = createSnapshotConsumer(() => hostScope);
  const scopeKey = consumer.syncScope().key!;
  const messages = consumer.hydrate(
    [
      user("u", "Question"),
      {
        id: "saved",
        role: "assistant",
        parts: [chatSnapshotPart(1, "Saved text")],
      },
      user("next", "Next question"),
    ],
    scopeKey,
  );
  const chat = mount({
    messages,
    status: "ready",
    intelligentUI: { consumer, scopeKey },
  });
  await screen.findByText("Live surface revision 1");

  consumer.beginStream({ messageId: "saved" })(chatSnapshotPart(2, "Newer"));
  chat.update({ input: "a" });
  await screen.findByText("Live surface revision 2");

  // Sixteen newer answers evict this one from the bounded visual ledger.
  act(() => {
    for (let i = 0; i < 16; i++)
      consumer.beginStream({ messageId: `newer-${i}` })(chatSnapshotPart(1));
  });
  chat.update({ input: "abc" });
  const saved = within(screen.getByTestId("message-assistant"));
  expect(saved.queryByText(/Live surface/)).toBeNull();
  expect(saved.getByText("Saved text")).toBeTruthy();
});
