// @vitest-environment jsdom
// Real composer, provider, hook, SDK chat and transport. Only fetch and the
// account providers are synthetic, so every assertion reads the outbound POST.
import { useLayoutEffect } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createUIMessageStreamResponse, type UIMessage } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatInput } from "@/components/VercelChat/ChatInput";
import {
  VercelChatProvider,
  useVercelChatContext,
} from "@/providers/VercelChatProvider";

const ext = vi.hoisted(() => {
  const file = (id: string) => ({ id, path: id, mime_type: "text/plain" });
  return {
    file,
    account: null as string | null,
    org: "org-a" as string | null,
    authenticated: true,
    token: vi.fn<() => Promise<string | null>>(),
    files: [file("a.txt"), file("b.txt")],
  };
});
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({
    authenticated: ext.authenticated,
    user: ext.authenticated ? { id: "actor" } : null,
    getAccessToken: ext.token,
  }),
}));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({ userData: { account_id: "self" } }),
}));
vi.mock("@/providers/ArtistProvider", () => ({
  useArtistProvider: () => ({ selectedArtist: null }),
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: ext.org, isInitialized: true }),
}));
vi.mock("@/providers/AccountOverrideProvider", () => ({
  useAccountOverride: () => ({ accountIdOverride: ext.account }),
}));
vi.mock("@/providers/PaymentProvider", () => ({
  usePaymentProvider: () => ({ refetchCredits: () => {} }),
}));
vi.mock("@/providers/ConversationsProvider", () => ({
  useConversationsProvider: () => ({ addOptimisticConversation: () => {} }),
}));
vi.mock("@/hooks/useAvailableModels", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/useArtistFilesForMentions", () => ({
  default: () => ({ files: ext.files }),
}));
vi.mock("@/lib/api/getClientApiBaseUrl", () => ({
  getClientApiBaseUrl: () => "https://recoup.invalid",
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ chatId: "chat" }) }));
vi.mock("react-toastify", () => ({ toast: { error: () => {} } }));

const A = "@[A](a.txt)";
const B = "@[B](b.txt)";
type Read = {
  path: string;
  account: string | null;
  signal?: AbortSignal | null;
  release: () => void;
};
let store: Record<string, string | number | Error>;
let reads: Read[];
let posts: { messages: UIMessage[] }[];
let postStatus: number[];
let hold: boolean;
/** Reads that answer late even though they were aborted. */
let deaf: boolean;
let holdPost: boolean;
let stops: number;
let current: ReturnType<typeof useVercelChatContext>;

const serve = (path: string, account: string | null) => {
  const value = store[path] ?? 404;
  if (value instanceof Error) throw value;
  if (typeof value === "number")
    return Response.json({ status: "error", error: "x" }, { status: value });
  return Response.json({
    status: "success",
    ...(account && { account_id: account }),
    content: account ? `${account} ${value}` : value,
    ...(path.endsWith(".png") && { encoding: "base64" }),
  });
};
beforeEach(() => {
  Object.assign(ext, { account: null, org: "org-a", authenticated: true });
  ext.files = [ext.file("a.txt"), ext.file("b.txt")];
  ext.token.mockReset().mockResolvedValue("synthetic-token");
  store = { "a.txt": "A1", "b.txt": "B1" };
  [reads, posts, postStatus, hold, deaf] = [[], [], [], false, false];
  holdPost = false;
  stops = 0;
  localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_RECOUP_INTELLIGENT_UI_CHAT", "false");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/sandboxes/file") {
      const path = url.searchParams.get("path")!;
      const account = url.searchParams.get("account_id");
      // The server's copy is fixed when the request arrives, however long the
      // body takes to download.
      let answer: Response | Error;
      try {
        answer = serve(path, account);
      } catch (error) {
        answer = error as Error;
      }
      await new Promise<void>((resolve, reject) => {
        reads.push({ path, account, signal: init.signal, release: resolve });
        init.signal?.addEventListener("abort", () => {
          if (!deaf) reject(new DOMException("Aborted", "AbortError"));
        });
        if (!hold) resolve();
      });
      if (answer instanceof Error) throw answer;
      return answer;
    }
    if (url.pathname === "/api/chat" && init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      const status = postStatus.shift();
      if (status) return Response.json({ error: "x" }, { status });
      return createUIMessageStreamResponse({
        stream: new ReadableStream({
          start(c) {
            if (holdPost) return;
            c.enqueue({ type: "finish" });
            c.close();
          },
        }),
        headers: { "x-workflow-run-id": "run" },
      });
    }
    if (url.pathname.endsWith("/stream"))
      return new Response(null, { status: 204 });
    if (url.pathname.endsWith("/stop")) {
      stops++;
      return Response.json({ success: true, stopped: false });
    }
    if (url.pathname.startsWith("/api/sessions/"))
      return Response.json({ messages: [], status: "success" });
    throw new Error(`Unexpected request ${init.method} ${url}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function Composer() {
  const context = useVercelChatContext();
  useLayoutEffect(() => {
    current = context;
  });
  return <ChatInput />;
}
async function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const element = (id = "chat") => (
    <QueryClientProvider client={client}>
      <VercelChatProvider chatId={id} sessionId="session">
        <Composer />
      </VercelChatProvider>
    </QueryClientProvider>
  );
  const view = render(element());
  await act(async () => {});
  return {
    rerender: (id?: string) => act(async () => view.rerender(element(id))),
  };
}
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20));
  });
const input = (value: string) => act(async () => current.setInput(value));
/** One change per character, as typing does. */
const type = async (value: string) => {
  for (const letter of value) await input(current.input + letter);
};
const pressEnter = () =>
  act(async () => {
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  });
const clickSend = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  });
const releaseAll = () =>
  act(async () => {
    hold = false;
    reads.forEach((read) => read.release());
  });
const sent = (index = 0) =>
  posts[index].messages
    .at(-1)!
    .parts.map((part) => (part.type === "text" ? part.text : part.type));

it("downloads once per change of mentioned files, not once per character", async () => {
  await mount();
  await input(`${A} `);
  await type("compare the hooks");
  expect(reads).toHaveLength(1);
  await type(` ${B}`);
  expect(reads.map((read) => read.path)).toEqual(["a.txt", "a.txt", "b.txt"]);
  await input("no mentions left");
  await type(" at all");
  expect(reads).toHaveLength(3);
});

it.each(["while typing", "after the last key"])(
  "sends the newest contents when a file is edited %s",
  async (when) => {
    await mount();
    await input(`${A} `);
    if (when === "while typing") store["a.txt"] = "A2";
    await type("go");
    if (when === "after the last key") store["a.txt"] = "A2";
    await clickSend();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(sent()).toEqual([`[Mentioned File: a.txt]\nA2\n\n${A} go`]);
  },
);

it.each([
  ["Enter", pressEnter],
  ["Send", clickSend],
])(
  "%s during a pending read sends once, with the newest contents",
  async (_, press) => {
    await mount();
    hold = true;
    await input(`${A} go`);
    expect(reads).toHaveLength(1);
    store["a.txt"] = "A2";
    hold = false;
    await press();
    await waitFor(() => expect(posts).toHaveLength(1));
    await settle();
    expect(reads[0].signal?.aborted).toBe(true);
    expect(posts).toHaveLength(1);
    expect(sent()).toEqual([`[Mentioned File: a.txt]\nA2\n\n${A} go`]);
    expect(current.input).toBe("");
  },
);

it("sends the text submitted, not text typed while the files are read", async () => {
  await mount();
  await input(`${A} go`);
  hold = true;
  await clickSend();
  await input(`${A} go and more`);
  expect(posts).toHaveLength(0);
  await releaseAll();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual([`[Mentioned File: a.txt]\nA1\n\n${A} go`]);
  expect(current.input).toBe(`${A} go and more`);
});

it("never sends the old contents of a deleted file", async () => {
  await mount();
  await input(`${A} go`);
  delete store["a.txt"];
  await clickSend();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.input).toBe(`${A} go`);
  expect(screen.getByRole("alert").textContent).toMatch(
    /nothing was sent.*remove the file mention/i,
  );
  await input("go without it");
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual(["go without it"]);
});

it("blocks a mention that left the file listing", async () => {
  const { rerender } = await mount();
  await input(`${A} go`);
  ext.files = [ext.file("b.txt")];
  await rerender();
  await clickSend();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.sendError).toContain("remove the file mentions");
});

it.each([
  ["account", () => (ext.account = "other")],
  ["organization", () => (ext.org = "org-b")],
  ["sign-out", () => (ext.authenticated = false)],
])(
  "sends nothing from the old scope after %s changes during the Send read",
  async (_, change) => {
    const { rerender } = await mount();
    await input(`${A} go`);
    hold = true;
    await clickSend();
    const old = reads.at(-1)!;
    change();
    await rerender();
    expect(old.signal?.aborted).toBe(true);
    await releaseAll();
    await settle();
    expect(posts).toHaveLength(0);
    if (!ext.account) return;
    await clickSend();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(sent()).toEqual([`[Mentioned File: a.txt]\nother A1\n\n${A} go`]);
  },
);

it.each([
  ["account", () => (ext.account = "other")],
  ["organization", () => (ext.org = "org-b")],
])(
  "drops a Send pressed during a pending read when the %s changes",
  async (_, change) => {
    const { rerender } = await mount();
    let token!: (value: string) => void;
    ext.token.mockReturnValueOnce(new Promise((done) => (token = done)));
    await input(`${A} go`);
    await pressEnter();
    change();
    await rerender();
    await act(async () => token("synthetic-token"));
    await settle();
    expect(posts).toHaveLength(0);
    expect(current.input).toBe(`${A} go`);
  },
);

it.each([
  ["Enter", pressEnter],
  ["Send, then Enter", clickSend],
])(
  "%s twice during a pending read sends one message and keeps text typed in between",
  async (_, press) => {
    await mount();
    hold = true;
    await input(`${A} go`);
    await press();
    await input(`${A} go and more`);
    await pressEnter();
    await releaseAll();
    await waitFor(() => expect(posts).toHaveLength(1));
    await settle();
    expect(posts).toHaveLength(1);
    expect(sent()).toEqual([`[Mentioned File: a.txt]\nA1\n\n${A} go`]);
    expect(current.input).toBe(`${A} go and more`);
  },
);

it("ignores Enter again before the pending read has even stopped", async () => {
  await mount();
  let token!: (value: string) => void;
  ext.token.mockReturnValue(new Promise((done) => (token = done)));
  await input(`${A} go`);
  await pressEnter();
  await input(`${A} ${B} go and more`);
  await pressEnter();
  await act(async () => token("synthetic-token"));
  await waitFor(() => expect(posts).toHaveLength(1));
  await settle();
  expect(posts).toHaveLength(1);
  expect(sent()).toEqual([`[Mentioned File: a.txt]\nA1\n\n${A} go`]);
  expect(current.input).toBe(`${A} ${B} go and more`);
});

const image = {
  type: "file" as const,
  mediaType: "image/png",
  url: "data:image/png;base64,T0xE",
};
/** Clicks as a browser reports them; keyboard activation has detail 0. */
const activate = (name: string, detail: number) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }), { detail });
  });
it.each([
  ["mouse Stop after Enter", pressEnter, 1, false],
  ["mouse Stop after Enter, early check settled", pressEnter, 1, true],
  ["keyboard Stop after Enter", pressEnter, 0, false],
  [
    "mouse Stop after a mouse Send",
    () => activate("Send message", 1),
    1,
    false,
  ],
  ["double-click on Send", () => activate("Send message", 1), 2, false],
])(
  "%s always stops: nothing sent, draft kept, later Send works once",
  async (_, send, detail, settled) => {
    await mount();
    hold = !settled;
    deaf = true;
    await act(async () => current.setAttachments([image]));
    await input(`${A} go`);
    hold = true;
    await send();
    await activate("Stop response", detail);
    expect(reads.at(-1)!.signal?.aborted).toBe(true);
    await releaseAll();
    await settle();
    expect(posts).toHaveLength(0);
    expect(current.input).toBe(`${A} go`);
    expect(current.attachments).toEqual([image]);
    store["a.txt"] = "A2";
    await clickSend();
    await waitFor(() => expect(posts).toHaveLength(1));
    await settle();
    expect(posts).toHaveLength(1);
    expect(sent()).toEqual(["file", `[Mentioned File: a.txt]\nA2\n\n${A} go`]);
    expect(current.input).toBe("");
    expect(current.attachments).toEqual([]);
  },
);

it("after dispatch, Enter still stops the response", async () => {
  await mount();
  holdPost = true;
  await input(`${A} go`);
  await pressEnter();
  await waitFor(() => expect(posts).toHaveLength(1));
  await pressEnter();
  await waitFor(() => expect(stops).toBe(1));
  expect(posts).toHaveLength(1);
});

it("sends only the new file after stopping and changing the mention", async () => {
  await mount();
  await input(`${A} go`);
  hold = true;
  deaf = true;
  await pressEnter();
  await activate("Stop response", 1);
  await input(`${B} go`);
  await releaseAll();
  await settle();
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual([`[Mentioned File: b.txt]\nB1\n\n${B} go`]);
});

const retryTwice = () =>
  act(async () => {
    const button = screen.getByRole("button", { name: "Retry" });
    button.click();
    button.click();
  });
it("sends once when Retry is clicked twice after a failed read", async () => {
  await mount();
  store["a.txt"] = 500;
  await input(`${A} go`);
  await clickSend();
  await settle();
  store["a.txt"] = "A2";
  await retryTwice();
  await waitFor(() => expect(posts).toHaveLength(1));
  await settle();
  expect(posts).toHaveLength(1);
  expect(sent()).toEqual([`[Mentioned File: a.txt]\nA2\n\n${A} go`]);
});

it("withdraws Retry when the draft is edited after a failed read", async () => {
  await mount();
  store["a.txt"] = 500;
  await input(`${A} go`);
  await clickSend();
  await settle();
  await input(`${B} something else`);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await act(async () => {
    await current.retrySendMessage!({
      preventDefault() {},
    } as React.FormEvent<HTMLFormElement>);
  });
  expect(posts).toHaveLength(0);
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual([
    `[Mentioned File: b.txt]\nB1\n\n${B} something else`,
  ]);
});

it("Retry does not send a draft whose attachments changed after a failed read", async () => {
  await mount();
  store["a.txt"] = 500;
  await input(`${A} go`);
  await clickSend();
  await settle();
  store["a.txt"] = "A2";
  await act(async () => current.setAttachments([image]));
  await retryTwice();
  await settle();
  expect(posts).toHaveLength(0);
});

it("keeps the submitted text when the read fails after newer typing", async () => {
  await mount();
  await input(`${A} go`);
  hold = true;
  store["a.txt"] = 500;
  await pressEnter();
  await input("typed since");
  await releaseAll();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.sendError).toMatch(/nothing was sent/i);
  expect(current.failedDraftPreview).toBe(`${A} go`);
  store["a.txt"] = "A2";
  await retryTwice();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual([`[Mentioned File: a.txt]\nA2\n\n${A} go`]);
  expect(current.input).toBe("typed since");
});

it("Retry under an unrelated error does not send the composer", async () => {
  const { rerender } = await mount();
  ext.files = [ext.file("b.txt")];
  await rerender();
  await input(`${A} go`);
  await clickSend();
  expect(current.sendError).toMatch(/^Mentioned files are not/);
  await input("an unrelated new message");
  await retryTwice();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.input).toBe("an unrelated new message");
});

it.each([
  ["account", () => (ext.account = "other")],
  ["organization", () => (ext.org = "org-b")],
])(
  "a failed read cannot be retried after the %s changes",
  async (_, change) => {
    const { rerender } = await mount();
    store["a.txt"] = 500;
    await input(`${A} go`);
    await clickSend();
    await settle();
    change();
    await rerender();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(posts).toHaveLength(0);
    expect(current.input).toBe(`${A} go`);
  },
);

it("keeps both the rejected message and text typed after it", async () => {
  await mount();
  postStatus = [503];
  hold = true;
  await input(`${A} go`);
  await pressEnter();
  await input("typed since");
  await releaseAll();
  await waitFor(() => expect(current.hasFailedSubmission).toBe(true));
  expect(current.failedDraftPreview).toBe(`${A} go`);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  });
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(sent(1)).toEqual([`[Mentioned File: a.txt]\nA1\n\n${A} go`]);
  expect(current.input).toBe("typed since");
});

it("reports a failed read at once while another file stalls", async () => {
  await mount();
  await input(`${A} ${B} go`);
  hold = true;
  store["b.txt"] = 500;
  await clickSend();
  const [stalled, failing] = reads.slice(-2);
  await act(async () => failing.release());
  await settle();
  expect(current.sendError).toMatch(/nothing was sent/i);
  expect(stalled.signal?.aborted).toBe(true);
  expect(posts).toHaveLength(0);
  expect(current.input).toBe(`${A} ${B} go`);
  hold = false;
  store["b.txt"] = "B2";
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(sent()).toEqual([
    `[Mentioned File: a.txt]\nA1\n\n[Mentioned File: b.txt]\nB2\n\n${A} ${B} go`,
  ]);
});

it("drops the message when the chat changes during the Send read", async () => {
  const { rerender } = await mount();
  await input(`${A} go`);
  hold = true;
  await clickSend();
  await rerender("another-chat");
  await releaseAll();
  await settle();
  expect(posts).toHaveLength(0);
});

it.each([
  ["a dropped connection", new TypeError("Failed to fetch")],
  ["a 500", 500],
  ["a 401", 401],
])(
  "recovers from %s with Retry and sends nothing partial",
  async (_, fault) => {
    await mount();
    store["b.txt"] = fault;
    await input(`${A} ${B} go`);
    await type(" on");
    await clickSend();
    await settle();
    expect(posts).toHaveLength(0);
    const retry = () =>
      act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      });
    await retry();
    await settle();
    expect(posts).toHaveLength(0);
    expect(current.sendError).toMatch(/nothing was sent/i);
    expect(current.input).toBe(`${A} ${B} go on`);
    store["b.txt"] = "B2";
    await retry();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(sent()).toEqual([
      `[Mentioned File: a.txt]\nA1\n\n[Mentioned File: b.txt]\nB2\n\n${A} ${B} go on`,
    ]);
  },
);

it("does not send when the session has expired", async () => {
  await mount();
  await input(`${A} go`);
  ext.token.mockResolvedValue(null);
  await clickSend();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.input).toBe(`${A} go`);
});

it("reads again when a rejected message is retried", async () => {
  await mount();
  postStatus = [503];
  await input(`${A} go`);
  await clickSend();
  await waitFor(() => expect(current.hasFailedSubmission).toBe(true));
  store["a.txt"] = "A2";
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  });
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(sent(1)).toEqual([`[Mentioned File: a.txt]\nA2\n\n${A} go`]);
  expect(current.input).toBe("");
});

it("Stop during the Send read keeps the draft and sends nothing", async () => {
  await mount();
  await input(`${A} go`);
  hold = true;
  await clickSend();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
  });
  expect(reads.at(-1)!.signal?.aborted).toBe(true);
  await releaseAll();
  await settle();
  expect(posts).toHaveLength(0);
  expect(current.input).toBe(`${A} go`);
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
});

it.each([
  ["the same file twice", [`${A} and ${A}`], ["A1"]],
  ["a removed file", [`${A} ${B}`, `${A} `], ["A1"]],
  [
    "a removed file, then undo",
    [`${A} ${B}`, `${A} `, `${A} ${B}`],
    ["A1", "B1"],
  ],
  ["a pasted pair", ["", `${B} vs ${A}`], ["A1", "B1"]],
])("sends exactly the files mentioned: %s", async (_, steps, contents) => {
  await mount();
  for (const step of steps) await input(step);
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  const [text] = sent();
  expect(text.match(/(?<=\]\n)[AB]1/g)).toEqual(contents);
});

it("attaches a mentioned image next to a mentioned text file", async () => {
  ext.files = [
    { id: "c.png", path: "c.png", mime_type: "image/png" },
    ext.file("a.txt"),
  ];
  store["c.png"] = "T0xE";
  await mount();
  await input(`${A} @[C](c.png) go`);
  store["c.png"] = "TkVX";
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].messages.at(-1)!.parts).toEqual([
    {
      type: "file",
      mediaType: "image/png",
      url: "data:image/png;base64,TkVX",
    },
    {
      type: "text",
      text: `[Mentioned File: a.txt]\nA1\n\n${A} @[C](c.png) go`,
    },
  ]);
});

it("reads no files for a message without mentions", async () => {
  await mount();
  await type("hello");
  await clickSend();
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(reads).toHaveLength(0);
});
