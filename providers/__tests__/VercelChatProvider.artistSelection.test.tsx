// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WorkspaceContextBar from "@/components/Chat/WorkspaceContextBar";
import NewChatBootstrap from "@/components/VercelChat/NewChatBootstrap";
import { ArtistProvider } from "../ArtistProvider";

// The home page flow: roster picker, artist provider, new chat, SDK stream and
// tool result are real. Accounts, network and layout shells are replaced.
const external = vi.hoisted(() => ({
  privy: {
    authenticated: true,
    ready: true,
    user: { id: "actor" },
    getAccessToken: async () => "synthetic-token",
  },
  user: { userData: { id: "account", account_id: "account" } },
  organization: { selectedOrgId: null, isInitialized: true },
  accountOverride: { accountIdOverride: null },
  payment: { refetchCredits: async () => {} },
  conversations: {
    addOptimisticConversation: () => {},
    refetchConversations: async () => {},
  },
  params: {},
  router: { push: () => {}, replace: () => {} },
  files: [],
}));
vi.mock("@privy-io/react-auth", () => ({ usePrivy: () => external.privy }));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => external.user,
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => external.organization,
}));
vi.mock("@/providers/AccountOverrideProvider", () => ({
  useAccountOverride: () => external.accountOverride,
}));
vi.mock("@/providers/PaymentProvider", () => ({
  usePaymentProvider: () => external.payment,
}));
vi.mock("@/providers/ConversationsProvider", () => ({
  useConversationsProvider: () => external.conversations,
}));
vi.mock("next/navigation", () => ({
  useParams: () => external.params,
  useRouter: () => external.router,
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
vi.mock("@/components/Chat/ChatGreeting", () => ({ default: () => null }));
vi.mock("@/components/Valuation/ValuationRunStatusChip", () => ({
  default: () => null,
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

const artist = (id: string) => ({
  account_id: id,
  name: `Artist ${id}`,
  account_socials: [],
});
let roster: ReturnType<typeof artist>[];
let sessions: { artistId?: string }[];
let stream: ReadableStreamDefaultController<UIMessageChunk> | undefined;

beforeEach(() => {
  roster = [artist("A"), artist("B")];
  sessions = [];
  stream = undefined;
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/api/artists")
      return Response.json({ status: "success", artists: roster });
    if (pathname === "/api/organizations")
      return Response.json({ organizations: [] });
    if (pathname === "/api/sessions") {
      sessions.push(JSON.parse(String(init.body)));
      return Response.json({
        session: { id: "session" },
        chat: { id: "chat" },
      });
    }
    if (pathname === "/api/chat")
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start: (controller) => void (stream = controller),
        }),
        headers: { "x-workflow-run-id": "run" },
      });
    return Response.json({ status: "success" });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const selected = (name: string) =>
  screen.findByRole("button", { name: `Roster: ${name}` });
const emit = (...chunks: UIMessageChunk[]) =>
  act(async () => chunks.forEach((chunk) => stream!.enqueue(chunk)));

async function pickArtistBAndSend() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ArtistProvider>
        <WorkspaceContextBar />
        <NewChatBootstrap />
      </ArtistProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await selected("Entire roster"));
  fireEvent.click(await screen.findByRole("button", { name: /Artist B/ }));
  await selected("Artist B");
  await waitFor(() => expect(sessions.at(-1)?.artistId).toBe("B"));

  const composer = screen.getByRole<HTMLTextAreaElement>("textbox");
  fireEvent.change(composer, { target: { value: "Plan a release" } });
  await waitFor(() =>
    expect(screen.getByLabelText("Send message")).toHaveProperty(
      "disabled",
      false,
    ),
  );
  fireEvent.submit(composer.form!);
  await screen.findByLabelText("Stop response");
  await waitFor(() => expect(stream).toBeDefined());
}
async function finish() {
  await emit({ type: "finish" });
  await act(async () => stream!.close());
  await screen.findByLabelText("Send message");
}

it("keeps the artist picked on the home page through a new chat", async () => {
  await pickArtistBAndSend();
  await emit(
    { type: "start", messageId: "answer" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "First part" },
  );
  await screen.findByText("First part");
  await selected("Artist B");

  await emit({ type: "text-delta", id: "t", delta: ", second part" });
  await screen.findByText("First part, second part");
  await finish();
  await selected("Artist B");
});

it("selects an artist created during the answer", async () => {
  await pickArtistBAndSend();
  roster = [...roster, artist("C")];
  await emit(
    { type: "start", messageId: "answer" },
    {
      type: "tool-input-available",
      toolCallId: "create",
      toolName: "create_new_artist",
      input: { name: "Artist C" },
    },
    {
      type: "tool-output-available",
      toolCallId: "create",
      output: {
        artist: { account_id: "C", name: "Artist C" },
        artistAccountId: "C",
        message: "Created",
        newRoomId: null,
      },
    },
  );
  await selected("Artist C");

  // The new artist gets its own session, and stays selected once it is ready.
  await waitFor(() => expect(sessions.at(-1)?.artistId).toBe("C"));
  await screen.findByLabelText("Send message");
  await selected("Artist C");
});
