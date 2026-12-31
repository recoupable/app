// @vitest-environment jsdom
import { createContext, useContext, useEffect, useState } from "react";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConversationsProvider,
  useConversationsProvider,
} from "@/providers/ConversationsProvider";
import RecentChats from "@/components/Sidebar/RecentChats/RecentChats";

// The real provider, hooks and dialogs run here. Only sign-in, routing and the
// network are replaced, so each test sees which chat a request names.
const mocks = vi.hoisted(() => ({
  account: null as unknown as React.Context<string>,
  token: "",
  params: {},
  router: { push: vi.fn() },
  privy: {
    authenticated: true,
    getAccessToken: async (): Promise<string> => mocks.token,
  },
}));
mocks.account = createContext("one");

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useParams: () => mocks.params,
}));
vi.mock("@privy-io/react-auth", () => ({ usePrivy: () => mocks.privy }));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => {
    const id = useContext(mocks.account);
    return { userData: { id, account_id: id } };
  },
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: null, isInitialized: true }),
}));
vi.mock("@/providers/ArtistProvider", () => ({
  useArtistProvider: () => ({ selectedArtist: null, isLoading: false }),
}));

type ServerChat = { id: string; title: string };
let server: Record<string, ServerChat[]>;
let writes: { path: string; token: string; body: Record<string, string> }[];
let creates: string[];
let finishCreate: () => void;
let api: ReturnType<typeof useConversationsProvider>;
let switchAccount: (account: string) => void;

const list = (prefix: string) =>
  [0, 1, 2, 3, 4].map((n) => ({
    id: `${prefix}${n}`,
    title: `Chat ${prefix}${n}`,
  }));
const json = (body: unknown) => new Response(JSON.stringify(body));

const fakeFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const { pathname } = new URL(String(input), "http://localhost");
  const headers = init.headers as Record<string, string> | undefined;
  const token = (headers?.Authorization ?? "").replace("Bearer ", "");
  const body = init.body ? JSON.parse(String(init.body)) : {};

  if (init.method === "POST") {
    creates.push(body.chatId);
    await new Promise<void>((resolve) => {
      finishCreate = resolve;
    });
    server[token].unshift({ id: body.chatId, title: "Saved chat" });
    return json({
      status: "success",
      chat: { id: body.chatId, topic: "Saved chat" },
    });
  }
  if (init.method === "PATCH") {
    writes.push({ path: pathname.replace(/^.*\/sessions/, ""), token, body });
    return json({ status: "success", chat: {} });
  }
  if (pathname.endsWith("chat-scope")) {
    return json({ sessionIds: server[token].map(({ id }) => `s-${id}`) });
  }
  return json({
    chats: server[token].map(({ id, title }) => ({
      id,
      title,
      accountId: token,
      sessionId: `s-${id}`,
      artistId: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    })),
  });
};

const App = () => {
  const [account, setAccount] = useState("one");
  useEffect(() => {
    switchAccount = (next) => {
      mocks.token = next;
      setAccount(next);
    };
  }, []);
  return (
    <mocks.account.Provider value={account}>
      <ConversationsProvider>
        <Probe />
        <RecentChats toggleModal={vi.fn()} />
      </ConversationsProvider>
    </mocks.account.Provider>
  );
};
const Probe = () => {
  const value = useConversationsProvider();
  useEffect(() => {
    api = value;
  }, [value]);
  return null;
};

const chat = (title: string) =>
  screen.getByText(title).closest("button") as HTMLElement;
const row = (title: string) => chat(title).parentElement as HTMLElement;
const options = (title: string) =>
  within(row(title)).getByLabelText("Chat options");
const shiftClick = (title: string) =>
  fireEvent.click(chat(title), { shiftKey: true });
const titles = () =>
  screen
    .getAllByText(/^Chat \w+$/)
    .filter((element) => element.closest("button"))
    .map((element) => element.textContent);
const choose = (title: string, action: "Rename" | "Delete") => {
  fireEvent.click(options(title));
  fireEvent.click(screen.getByRole("menuitem", { name: action }));
};
const confirm = async (action: "Rename" | "Delete") => {
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: action }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const typeName = (value: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });

/**
 * Each way the list can change after Chat a0 was selected, what it then shows,
 * and the Shift-clicks that select a range in it.
 */
const changes = [
  {
    name: "a reorder",
    account: "one",
    titles: ["Chat a3", "Chat a0", "Chat a4", "Chat a1", "Chat a2"],
    clicks: ["Chat a1"],
    rangeIds: ["a0", "a4", "a1"],
    apply: async () => {
      const [a0, a1, a2, a3, a4] = server.one;
      server.one = [a3, a0, a4, a1, a2];
      await api.refetchConversations();
    },
  },
  {
    name: "a refetch with a new, a renamed and a removed chat",
    account: "one",
    titles: ["Chat a0", "Chat new", "Chat renamed", "Chat a3", "Chat a4"],
    clicks: ["Chat a3"],
    rangeIds: ["a0", "a9", "a1", "a3"],
    apply: async () => {
      const [a0, a1, , a3, a4] = server.one;
      const added = { id: "a9", title: "Chat new" };
      server.one = [a0, added, { ...a1, title: "Chat renamed" }, a3, a4];
      await api.refetchConversations();
    },
  },
  {
    name: "an account switch",
    account: "two",
    titles: ["Chat b0", "Chat b1", "Chat b2", "Chat b3", "Chat b4"],
    clicks: ["Chat b1", "Chat b3"],
    rangeIds: ["b1", "b2", "b3"],
    apply: async () => switchAccount("two"),
  },
];

const firstTitles = list("a").map(({ title }) => title);

beforeEach(async () => {
  server = { one: list("a"), two: list("b") };
  writes = [];
  creates = [];
  mocks.token = "one";
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
  await screen.findByText("Chat a0");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(changes)("after $name", (change) => {
  const target = change.titles[2];
  const { apply, account } = change;
  const targetId = () =>
    server[account].find(({ title }) => title === target)?.id;
  const changeList = async () => {
    await act(apply);
    await waitFor(() => expect(titles()).toEqual(change.titles));
  };

  // With both lists loaded, a switch replaces the rows without the skeleton
  // that would otherwise mount fresh ones.
  beforeEach(async () => {
    if (account === "one") return;
    act(() => switchAccount(account));
    await screen.findByText(change.titles[0]);
    act(() => switchAccount("one"));
    await waitFor(() => expect(titles()).toEqual(firstTitles));
  });

  it("a range selects, and bulk delete removes, the chats now shown", async () => {
    shiftClick("Chat a0");
    await changeList();
    change.clicks.forEach(shiftClick);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await confirm("Delete");
    expect(writes).toEqual(
      change.rangeIds.map((id) => ({
        path: `/s-${id}`,
        token: account,
        body: { status: "archived" },
      })),
    );
  });

  it("rename opens with the chat's current name and renames it", async () => {
    await changeList();
    choose(target, "Rename");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      target,
    );
    typeName("Tour plan");
    await confirm("Rename");
    expect(writes).toEqual([
      {
        path: `/s-${targetId()}/chats/${targetId()}`,
        token: account,
        body: { title: "Tour plan" },
      },
    ]);
  });

  it("delete names the chat and removes it", async () => {
    await changeList();
    choose(target, "Delete");
    expect(screen.getByRole("dialog").textContent).toContain(`"${target}"`);
    await confirm("Delete");
    expect(writes).toEqual([
      {
        path: `/s-${targetId()}`,
        token: account,
        body: { status: "archived" },
      },
    ]);
  });
});

it("a menu left open during a reorder still acts on its own chat", async () => {
  fireEvent.click(options("Chat a1"));
  await act(changes[0].apply);
  await waitFor(() => expect(titles()).toEqual(changes[0].titles));
  expect(within(row("Chat a1")).queryByRole("menu")).not.toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  await confirm("Delete");
  expect(writes.map(({ path }) => path)).toEqual(["/s-a1"]);
});

it("keeps the hover on the same chat when the list is reordered", async () => {
  fireEvent.mouseEnter(row("Chat a1"));
  await act(changes[0].apply);
  await waitFor(() => expect(titles()).toEqual(changes[0].titles));
  expect(
    titles().filter((title) =>
      options(title as string).classList.contains("opacity-100"),
    ),
  ).toEqual(["Chat a1"]);
});

it("creates a new chat exactly once while its row is used and refetched", async () => {
  act(() => {
    api.addOptimisticConversation("Chat draft", "a8", "s-a8", "Hello");
  });
  await waitFor(() => expect(creates).toEqual(["a8"]));

  // Each of these renders the pending row again while the request is open.
  fireEvent.mouseEnter(row("Chat draft"));
  fireEvent.mouseLeave(row("Chat draft"));
  shiftClick("Chat draft");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => {});
  expect(creates).toEqual(["a8"]);

  await act(async () => finishCreate());
  await screen.findByText("Saved chat");
  await act(async () => {
    await api.refetchConversations();
  });
  fireEvent.mouseEnter(row("Saved chat"));
  await act(async () => {});
  expect(creates).toEqual(["a8"]);
});
