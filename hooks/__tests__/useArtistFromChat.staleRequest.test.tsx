// @vitest-environment jsdom
import { useEffect } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchArtists } from "@/lib/artists/fetchArtists";
import { ArtistProvider, useArtistProvider } from "@/providers/ArtistProvider";
import { useArtistFromChat } from "@/hooks/useArtistFromChat";
import type { ArtistRecord } from "@/types/Artist";

interface View {
  sessionId: string | null;
  orgId: string | null;
  userId: string | null;
}
const state = vi.hoisted(() => ({ view: {} as View }));
const getAccessToken = vi.hoisted(() => async () => "token");
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({ authenticated: !!state.view.userId, getAccessToken }),
}));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({
    userData: state.view.userId && {
      id: state.view.userId,
      account_id: state.view.userId,
    },
  }),
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: state.view.orgId }),
}));
vi.mock("@/lib/artists/fetchArtists", () => ({ fetchArtists: vi.fn() }));
vi.mock("@/lib/sessions/getSessionById", () => ({
  getSessionById: async (id: string) => ({
    session: {
      artistId: { "chat-a": "a", "chat-a2": "a", "chat-b": "b" }[id] ?? null,
    },
  }),
}));

const fetchRoster = vi.mocked(fetchArtists);
const [a, b] = [
  { account_id: "a", name: "A" },
  { account_id: "b", name: "B" },
] as ArtistRecord[];
const STORAGE_KEY = "RECOUP_ARTIST_SELECTIONS";
const savedArtist = (scope = "user:personal") =>
  JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")[scope]?.account_id;

/** Runs one timer per act so React commits between events, as in a browser. */
const elapse = async (ms: number) => {
  let done = false;
  setTimeout(() => (done = true), ms);
  while (!done) {
    await act(async () => {
      await vi.advanceTimersToNextTimerAsync();
    });
  }
};

/** Opens artist A's chat and leaves its roster request in flight. */
const openChatWithPendingRoster = async (
  trigger: "first load" | "timer retry",
) => {
  let provider!: ReturnType<typeof useArtistProvider>;
  // `useVercelChat` sends `selectedArtist.account_id`, so every committed
  // selection is what a message sent at that moment would carry.
  const sendable: (string | undefined)[] = [];
  const ChatLink = ({ sessionId }: { sessionId: string }) => {
    useArtistFromChat({ sessionId });
    return null;
  };
  const Page = () => {
    provider = useArtistProvider();
    useEffect(() => void sendable.push(provider.selectedArtist?.account_id));
    const { sessionId } = state.view;
    return sessionId ? <ChatLink sessionId={sessionId} /> : null;
  };
  const client = new QueryClient();
  const app = () => (
    <QueryClientProvider client={client}>
      <ArtistProvider>
        <Page />
      </ArtistProvider>
    </QueryClientProvider>
  );

  let resolve!: (roster: ArtistRecord[]) => void;
  const pending = new Promise<ArtistRecord[]>((done) => (resolve = done));
  let failing = trigger === "timer retry";
  fetchRoster.mockImplementation(async (_token, orgId) => {
    if (orgId) return [a];
    if (failing) throw new Error("unavailable");
    return pending;
  });
  const { rerender } = render(app());
  if (failing) {
    await elapse(20_000);
    failing = false;
    const failed = fetchRoster.mock.calls.length;
    await elapse(20_000);
    expect(fetchRoster).toHaveBeenCalledTimes(failed + 1);
  } else {
    await elapse(100);
  }
  expect(provider.selectedArtist).toBeNull();

  return {
    provider: () => provider,
    show: async (next: Partial<View>) => {
      state.view = { ...state.view, ...next };
      rerender(app());
      await elapse(100);
    },
    finishRequest: async () => {
      sendable.length = 0;
      await act(async () => resolve([a, b]));
      await elapse(100);
      return sendable;
    },
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ "user:personal": b }));
  state.view = { sessionId: "chat-a", orgId: null, userId: "user" };
  fetchRoster.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each(["first load", "timer retry"] as const)("%s", (trigger) => {
  it("selects the chat's artist when nothing changed but a re-render", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({});
    await chat.finishRequest();
    expect(chat.provider().selectedArtist?.account_id).toBe("a");
    expect(savedArtist()).toBe("a");
  });

  it("selects the artist after moving to another chat of the same artist", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ sessionId: "chat-a2" });
    await chat.finishRequest();
    expect(chat.provider().selectedArtist?.account_id).toBe("a");
  });

  it("keeps the saved artist after leaving for a page with no session", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ sessionId: null });
    expect(await chat.finishRequest()).not.toContain("a");
    expect(chat.provider().selectedArtist?.account_id).toBe("b");
    expect(savedArtist()).toBe("b");
  });

  it("keeps an artist picked by hand after leaving the chat", async () => {
    localStorage.clear();
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ sessionId: null });
    act(() => chat.provider().setSelectedArtist(b));
    expect(await chat.finishRequest()).not.toContain("a");
    expect(chat.provider().selectedArtist?.account_id).toBe("b");
    expect(savedArtist()).toBe("b");
  });

  it("never selects the old artist in another artist's chat", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ sessionId: "chat-b" });
    expect(await chat.finishRequest()).not.toContain("a");
    expect(chat.provider().selectedArtist?.account_id).toBe("b");
    expect(savedArtist()).toBe("b");
  });

  it("does not change the old organization's saved artist after a switch", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ orgId: "org" });
    await chat.finishRequest();
    expect(savedArtist("user:org")).toBe("a");
    expect(savedArtist()).toBe("b");
  });

  it("does not change the saved artist after sign-out", async () => {
    const chat = await openChatWithPendingRoster(trigger);
    await chat.show({ userId: null });
    await chat.finishRequest();
    expect(chat.provider().selectedArtist).toBeNull();
    expect(savedArtist()).toBe("b");
  });
});
