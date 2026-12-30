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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createUIMessageStreamResponse,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Messages } from "../messages";
import {
  VercelChatProvider,
  useVercelChatContext,
} from "@/providers/VercelChatProvider";

// The provider, chat hook, SDK, transport and message components are real; only
// account providers, network and layout-dependent shells are replaced.
const external = vi.hoisted(() => ({
  getAccessToken: async () => "synthetic-token",
  refetchCredits: async () => {},
  updateChatState: () => {},
  files: [],
  renders: [] as string[],
}));
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({
    authenticated: true,
    user: { id: "actor" },
    getAccessToken: external.getAccessToken,
  }),
}));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({ userData: { account_id: "account" } }),
}));
vi.mock("@/providers/ArtistProvider", () => ({
  useArtistProvider: () => ({
    selectedArtist: { account_id: "artist" },
    updateChatState: external.updateChatState,
  }),
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: "org", isInitialized: true }),
}));
vi.mock("@/providers/AccountOverrideProvider", () => ({
  useAccountOverride: () => ({ accountIdOverride: null }),
}));
vi.mock("@/providers/PaymentProvider", () => ({
  usePaymentProvider: () => ({ refetchCredits: external.refetchCredits }),
}));
vi.mock("@/providers/ConversationsProvider", () => ({
  useConversationsProvider: () => ({ addOptimisticConversation: () => {} }),
}));
vi.mock("@/hooks/useAvailableModels", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/useArtistFilesForMentions", () => ({
  default: () => ({ files: external.files }),
}));
vi.mock("@/lib/api/getClientApiBaseUrl", () => ({
  getClientApiBaseUrl: () => "https://recoup.invalid",
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ chatId: "chat" }) }));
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
// Called once per MessageParts render; records the first text of the message.
vi.mock("@/lib/chat/collapseTodoParts", () => ({
  collapseTodoParts: (parts: UIMessage["parts"]) => {
    const text = parts.find((part) => part.type === "text");
    external.renders.push(text?.type === "text" ? text.text : "");
    return parts;
  },
}));

const saved = (chatId: string): UIMessage[] => [
  {
    id: `${chatId}-u1`,
    role: "user",
    parts: [{ type: "text", text: `First question in ${chatId}` }],
  },
  {
    id: `${chatId}-a1`,
    role: "assistant",
    parts: [{ type: "text", text: `First answer in ${chatId}` }],
  },
];

let chat: ReturnType<typeof useVercelChatContext>;
function Probe() {
  const context = useVercelChatContext();
  React.useLayoutEffect(() => {
    chat = context;
  });
  return null;
}

let streams: ReadableStreamDefaultController<UIMessageChunk>[];
let posts: { messages: UIMessage[] }[];
let deletes: string[];
const writeText = vi.fn(async () => {});

beforeEach(() => {
  streams = [];
  posts = [];
  deletes = [];
  external.renders = [];
  localStorage.clear();
  writeText.mockClear();
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const { pathname, href } = new URL(String(input));
    const method = init.method ?? "GET";
    if (method === "DELETE") {
      deletes.push(href);
      return new Response(null, { status: 204 });
    }
    if (method === "PATCH") return Response.json({ status: "success" });
    if (pathname.endsWith("/stream"))
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "finish" });
            controller.close();
          },
        }),
        headers: { "x-workflow-run-id": "resumed" },
      });
    if (pathname === "/api/chat") {
      posts.push(JSON.parse(String(init.body)));
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start: (controller) => void streams.push(controller),
        }),
        headers: { "x-workflow-run-id": "run" },
      });
    }
    return Response.json({ messages: saved(pathname.split("/")[5]) });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const element = (chatId: string) => (
    <QueryClientProvider client={client}>
      <VercelChatProvider chatId={chatId} sessionId="session">
        <Messages />
        <Probe />
      </VercelChatProvider>
    </QueryClientProvider>
  );
  const view = render(element("chat"));
  await screen.findByText("First answer in chat");
  await waitFor(() => expect(chat.status).toBe("ready"));
  return { open: (chatId: string) => view.rerender(element(chatId)) };
}
async function send(text: string) {
  act(() => chat.setInput(text));
  const count = streams.length;
  act(() => {
    void chat.handleSendMessage({
      preventDefault() {},
    } as React.FormEvent<HTMLFormElement>);
  });
  await waitFor(() => expect(streams).toHaveLength(count + 1));
}
const emit = (...chunks: UIMessageChunk[]) =>
  act(async () => chunks.forEach((chunk) => streams.at(-1)!.enqueue(chunk)));
const finish = async () => {
  await emit({ type: "finish" });
  await act(async () => streams.at(-1)!.close());
  await waitFor(() => expect(chat.isGeneratingResponse).toBe(false));
};
const lastText = (body: { messages: UIMessage[] }) =>
  body.messages.at(-1)!.parts.map((part) => "text" in part && part.text);
/** The message frame around some visible text. */
const frame = (text: string | RegExp) =>
  within(
    screen
      .getByText(text)
      .closest<HTMLElement>(
        "[data-testid^='message-']:not([data-testid='message-content'])",
      )!,
  );

it("streams text and a tool result into the live message without rendering settled ones", async () => {
  await mount();
  await send("Second question");
  await emit(
    { type: "start", messageId: "a2" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Partial" },
  );
  await screen.findByText("Partial");
  external.renders = [];

  await emit({ type: "text-delta", id: "t", delta: " answer" });
  await screen.findByText("Partial answer");
  act(() => chat.setInput("typing ahead"));
  await emit({
    type: "tool-input-available",
    toolCallId: "call",
    toolName: "synthetic_lookup",
    input: {},
    dynamic: true,
  });
  await screen.findByText("Using synthetic_lookup");
  await emit({
    type: "tool-output-available",
    toolCallId: "call",
    output: {
      content: [{ type: "text", text: "Tool finished" }],
      isError: false,
    },
    dynamic: true,
  });
  await waitFor(() =>
    expect(screen.queryByText("Using synthetic_lookup")).toBeNull(),
  );

  expect(external.renders.length).toBeGreaterThan(0);
  expect(
    external.renders.filter((text) => !text.startsWith("Partial")),
  ).toEqual([]);

  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await finish();
  await waitFor(() =>
    expect(
      frame("First answer in chat").getByRole("button", { name: "Retry" }),
    ).toBeTruthy(),
  );
});

it("retries and copies the latest answer after a later turn", async () => {
  await mount();
  await send("Second question");
  await emit(
    { type: "start", messageId: "a2" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Second" },
  );
  await screen.findByText("Second");
  await emit(
    { type: "text-delta", id: "t", delta: " answer" },
    { type: "text-end", id: "t" },
  );
  await finish();
  const second = await waitFor(() => frame("Second answer"));

  fireEvent.click(second.getByRole("button", { name: "Copy response" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("Second answer"));

  // Retry regenerates the last question, whichever answer it is pressed on.
  fireEvent.click(
    frame("First answer in chat").getByRole("button", { name: "Retry" }),
  );
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(lastText(posts[1])).toEqual(["Second question"]);
  await waitFor(() => expect(screen.queryByText("Second answer")).toBeNull());
  await finish();
});

it("edits a settled question, drops what followed and streams the new answer", async () => {
  await mount();
  await send("Second question");
  await emit(
    { type: "start", messageId: "a2" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Second answer" },
    { type: "text-end", id: "t" },
  );
  await finish();

  fireEvent.click(
    frame("First question in chat").getByRole("button", { name: "Edit" }),
  );
  const editor = screen.getByTestId("message-editor");
  fireEvent.change(editor, { target: { value: "Edited question" } });
  fireEvent.click(screen.getByTestId("message-editor-send-button"));

  await waitFor(() => expect(posts).toHaveLength(2));
  expect(deletes).toHaveLength(1);
  expect(deletes[0]).toContain("chat-u1");
  expect(lastText(posts[1])).toEqual(["Edited question"]);
  await screen.findByText("Edited question");
  for (const text of [
    "First question in chat",
    "First answer in chat",
    "Second question",
    "Second answer",
  ])
    expect(screen.queryByText(text)).toBeNull();
  await emit(
    { type: "start", messageId: "a3" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Edited answer" },
  );
  await screen.findByText("Edited answer");
  await finish();
});

it("shows and retries the newly opened chat after switching", async () => {
  const view = await mount();
  view.open("other");
  await screen.findByText("First answer in other");
  expect(screen.queryByText("First answer in chat")).toBeNull();
  await waitFor(() => expect(chat.status).toBe("ready"));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(lastText(posts[0])).toEqual(["First question in other"]);
  await finish();
});
