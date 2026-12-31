// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ArtistProvider, useArtistProvider } from "../ArtistProvider";
import {
  VercelChatProvider,
  useVercelChatContext,
} from "../VercelChatProvider";

type ChatState = { status: string; messages: UIMessage[] };
const external = vi.hoisted(() => ({
  setChat: undefined as unknown as (next: unknown) => void,
  fetchArtists: vi.fn(),
}));
vi.mock("@privy-io/react-auth", () => {
  const privy = {
    authenticated: true,
    ready: true,
    getAccessToken: async () => "synthetic-token",
  };
  return { usePrivy: () => privy };
});
vi.mock("@/providers/UserProvder", () => {
  const user = { userData: { id: "user", account_id: "account" } };
  return { useUserProvider: () => user };
});
vi.mock("@/providers/OrganizationProvider", () => {
  const organization = { selectedOrgId: "org", isInitialized: true };
  return { useOrganization: () => organization };
});
vi.mock("@/lib/artists/fetchArtists", () => ({
  fetchArtists: external.fetchArtists,
}));
// The stream itself is covered elsewhere. Here only its updates matter.
vi.mock("@/hooks/useVercelChat", () => ({
  useVercelChat: () => {
    const [chat, setChat] = React.useState<ChatState>({
      status: "ready",
      messages: [],
    });
    external.setChat = setChat as (next: unknown) => void;
    return chat;
  },
}));

const artistA = { account_id: "a", name: "Artist A" };
const artistB = { account_id: "b", name: "Artist B" };
const answer = (text: string): ChatState => ({
  status: "streaming",
  messages: [
    { id: "q", role: "user", parts: [{ type: "text", text: "Question" }] },
    { id: "r", role: "assistant", parts: [{ type: "text", text }] },
  ],
});

type ArtistContext = ReturnType<typeof useArtistProvider>;
const onArtistRender = vi.fn<(context: ArtistContext) => void>();
const artistContext = () => onArtistRender.mock.lastCall![0];
function ArtistProbe({ onRender }: { onRender: typeof onArtistRender }) {
  const context = useArtistProvider();
  onRender(context);
  return <p>Artist: {context.selectedArtist?.name ?? "All artists"}</p>;
}
function ChatProbe() {
  const { messages } = useVercelChatContext();
  const { selectedArtist } = useArtistProvider();
  const part = messages.at(-1)?.parts[0];
  return (
    <p>
      {selectedArtist?.name ?? "All artists"} says{" "}
      {part?.type === "text" ? part.text : "nothing"}
    </p>
  );
}

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
async function renderChat() {
  const view = render(
    <QueryClientProvider client={client}>
      <ArtistProvider>
        <ArtistProbe onRender={onArtistRender} />
        <VercelChatProvider chatId="chat" sessionId="session">
          <ChatProbe />
        </VercelChatProvider>
      </ArtistProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(artistContext().artists).toHaveLength(1));
  return view;
}

beforeEach(() => {
  localStorage.clear();
  client.clear();
  onArtistRender.mockClear();
  external.fetchArtists.mockReset().mockResolvedValue([artistA]);
});
afterEach(cleanup);

it("does not render artist consumers while an answer streams", async () => {
  const view = await renderChat();
  const before = onArtistRender.mock.calls.length;

  for (const text of ["One", "One two", "One two three"]) {
    act(() => external.setChat(answer(text)));
    expect(view.container.textContent).toContain(`says ${text}`);
  }

  expect(onArtistRender).toHaveBeenCalledTimes(before);
});

it("still selects an artist created during the answer after the roster refreshes", async () => {
  const view = await renderChat();
  act(() => artistContext().setSelectedArtist(artistContext().artists[0]));
  expect(view.container.textContent).toContain("Artist A says nothing");

  act(() => external.setChat(answer("Creating")));
  external.fetchArtists.mockResolvedValue([artistA, artistB]);
  await act(() => artistContext().getArtists("b"));

  await waitFor(() =>
    expect(view.container.textContent).toContain("Artist B says Creating"),
  );
  expect(view.container.textContent).toContain("Artist: Artist B");
});
