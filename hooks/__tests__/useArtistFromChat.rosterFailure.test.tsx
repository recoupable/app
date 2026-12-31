// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchArtists } from "@/lib/artists/fetchArtists";
import { ArtistProvider, useArtistProvider } from "@/providers/ArtistProvider";
import { useArtistFromChat } from "@/hooks/useArtistFromChat";
import type { ArtistRecord } from "@/types/Artist";

const auth = vi.hoisted(() => ({
  authenticated: true,
  getAccessToken: async () => "token",
}));
vi.mock("@privy-io/react-auth", () => ({ usePrivy: () => auth }));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({ userData: { id: "user", account_id: "user" } }),
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: null }),
}));
vi.mock("@/lib/artists/fetchArtists", () => ({ fetchArtists: vi.fn() }));
vi.mock("@/lib/sessions/getSessionById", () => ({
  getSessionById: async () => ({ session: { artistId: "artist-a" } }),
}));

const fetchRoster = vi.mocked(fetchArtists);
const roster = [{ account_id: "artist-a", name: "A" }] as ArtistRecord[];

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

const openArtistChat = () => {
  const client = new QueryClient();
  return renderHook(
    () => {
      useArtistFromChat({ sessionId: "session" });
      return useArtistProvider();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <ArtistProvider>{children}</ArtistProvider>
        </QueryClientProvider>
      ),
    },
  );
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  fetchRoster.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("does not refetch in a loop while the roster keeps failing", async () => {
  fetchRoster.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    throw new Error("unavailable");
  });
  const { result } = openArtistChat();

  await elapse(20_000);

  // The first request plus react-query's three normal retries.
  expect(fetchRoster).toHaveBeenCalledTimes(4);
  expect(result.current.isError).toBe(true);
});

it("selects the chat's artist after an outage without any user action", async () => {
  let down = true;
  fetchRoster.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (down) throw new Error("unavailable");
    return roster;
  });
  const { result } = openArtistChat();

  // One slow retry fails too, so this also proves the retry continues.
  await elapse(45_000);
  expect(fetchRoster).toHaveBeenCalledTimes(5);
  expect(result.current.selectedArtist).toBeNull();

  down = false;
  await elapse(30_000);
  expect(result.current.selectedArtist?.account_id).toBe("artist-a");

  const settled = fetchRoster.mock.calls.length;
  await elapse(120_000);
  expect(fetchRoster).toHaveBeenCalledTimes(settled);
});

it("keeps retrying when requests fail instantly", async () => {
  fetchRoster.mockImplementation(async () => {
    // Hang after 20 calls so a returning loop fails the test, not the machine.
    if (fetchRoster.mock.calls.length > 20) await new Promise(() => {});
    throw new Error("unavailable");
  });
  openArtistChat();

  await elapse(100_000);

  // Four initial attempts by 7s, then one each at about 37s, 67s and 97s.
  expect(fetchRoster).toHaveBeenCalledTimes(7);
});
