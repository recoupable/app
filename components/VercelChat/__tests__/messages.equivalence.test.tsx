// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Chat, useChat } from "@ai-sdk/react";
import type { UIMessage, UIMessageChunk } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Messages } from "../messages";
import { VercelChatContext } from "@/providers/VercelChatProvider";

// Skipping a render must never change what is on screen. Two conversations read
// one real SDK chat: the shipped one, and one whose messages always render.
// After every generated step their HTML has to be identical.
const AlwaysRender = vi.hoisted(() => ({
  context: undefined as unknown as React.Context<boolean>,
}));
vi.mock("../message", async (original) => {
  const { createContext, createElement, useContext } = await import("react");
  const { default: Memoised } = await original<typeof import("../message")>();
  const context = (AlwaysRender.context = createContext(false));
  const Unmemoised = (Memoised as unknown as { type: typeof Memoised }).type;
  function Message(props: React.ComponentProps<typeof Memoised>) {
    return createElement(useContext(context) ? Unmemoised : Memoised, props);
  }
  return { default: Message };
});
vi.mock("@/providers/VercelChatProvider", async () => {
  const { createContext, useContext } = await import("react");
  const VercelChatContext = createContext(undefined);
  return {
    VercelChatContext,
    useVercelChatContext: () => useContext(VercelChatContext),
  };
});
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({ getAccessToken: async () => "synthetic-token" }),
}));
vi.mock("@/hooks/useDeleteTrailingMessages", () => ({
  useDeleteTrailingMessages: () => ({
    deleteTrailingMessages: async () => {},
    isDeletingTrailingMessages: false,
  }),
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

const STEPS = 60;
const SEEDS = 12;

/** Small seeded generator, so a failing sequence can be replayed. */
function random(seed: number) {
  let state = seed + 1;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T,>(items: T[]) => items[Math.floor(next() * items.length)],
  };
}

function savedMessages(prefix: string): UIMessage[] {
  const parts: UIMessage["parts"][] = [
    [
      { type: "reasoning", text: "**Plan**\n\nCheck streams.", state: "done" },
      { type: "text", text: `${prefix} saved answer`, state: "done" },
    ],
    [
      {
        type: "tool-bash",
        toolCallId: `${prefix}-stopped`,
        state: "input-available",
        input: { command: "stopped" },
      } as UIMessage["parts"][number],
    ],
  ];
  return parts.flatMap((answer, i): UIMessage[] => [
    {
      id: `${prefix}-u${i}`,
      role: "user",
      parts: [{ type: "text", text: `${prefix} question ${i}` }],
    },
    { id: `${prefix}-a${i}`, role: "assistant", parts: answer },
  ]);
}

let nextId = 0;
function createChat(prefix: string) {
  let stream: ReadableStreamDefaultController<UIMessageChunk> | undefined;
  const chat = new Chat<UIMessage>({
    id: prefix,
    messages: savedMessages(prefix),
    generateId: () => `id-${nextId++}`,
    transport: {
      sendMessages: async ({ abortSignal }) =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            stream = controller;
            abortSignal?.addEventListener("abort", () => {
              if (stream === controller) stream = undefined;
              controller.error(new DOMException("Stopped", "AbortError"));
            });
          },
        }),
      reconnectToStream: async () => null,
    },
  });
  return {
    chat,
    stream: () => stream,
    end: () => {
      stream = undefined;
    },
  };
}

/** Lets a sequence type into the composer and see what a retry acted on. */
function createControl() {
  let rerender = () => {};
  let reloads = 0;
  return {
    bind: (next: () => void) => {
      rerender = next;
    },
    rerender: () => rerender(),
    onReload: (messageCount: number) => {
      reloads = messageCount;
    },
    lastReload: () => reloads,
  };
}

function Conversations({
  chat,
  control,
  throttle,
}: {
  chat: Chat<UIMessage>;
  control: ReturnType<typeof createControl>;
  throttle: number;
}) {
  const state = useChat({ chat, experimental_throttle: throttle });
  const [input, setInput] = React.useState("");
  React.useEffect(() => {
    control.bind(() => setInput((value) => `${value}x`));
  }, [control]);
  const value = {
    ...state,
    input,
    workspaceStatus: "ready",
    // Rebuilt on every render over the current messages, as in the provider.
    reload: () => {
      control.onReload(state.messages.length);
      void state.regenerate().catch(() => {});
    },
  };
  return (
    <VercelChatContext.Provider
      value={value as unknown as React.ContextType<typeof VercelChatContext>}
    >
      <section data-side="shipped">
        <Messages />
      </section>
      <AlwaysRender.context.Provider value>
        <section data-side="reference">
          <Messages />
        </section>
      </AlwaysRender.context.Provider>
    </VercelChatContext.Provider>
  );
}

const side = (name: string) =>
  document.querySelector<HTMLElement>(`[data-side="${name}"]`)!;
/** What a user sees, without React's generated ids and animation progress. */
const visible = (name: string) => {
  const root = side(name);
  const values = [...root.querySelectorAll("textarea")].map((t) => t.value);
  return (
    root.innerHTML
      .replace(/_r_\w+_|radix-[^"\s]+/g, "ID")
      .replace(/ style="[^"]*"/g, "") + values.join("|")
  );
};

/** Chunks the server may legally send next, given what is still open. */
function createAnswer(rng: ReturnType<typeof random>) {
  let part = 0;
  let text: string | undefined;
  let reasoning: string | undefined;
  let tool: { id: string; state: string } | undefined;
  return (first: boolean): UIMessageChunk[] => {
    if (first)
      return rng.chance(0.7)
        ? [{ type: "start", messageId: `answer-${nextId++}` }]
        : [{ type: "start" }];
    if (text) {
      const id = text;
      if (rng.chance(0.6))
        return [{ type: "text-delta", id, delta: ` word${part++}` }];
      text = undefined;
      return [{ type: "text-end", id }];
    }
    if (reasoning) {
      const id = reasoning;
      if (rng.chance(0.5))
        return [{ type: "reasoning-delta", id, delta: ` thought${part++}` }];
      reasoning = undefined;
      return [{ type: "reasoning-end", id }];
    }
    if (tool) {
      const { id, state } = tool;
      if (state === "input" && rng.chance(0.3))
        return [
          { type: "tool-input-delta", toolCallId: id, inputTextDelta: " " },
        ];
      if (state === "input") {
        tool.state = "available";
        return [
          {
            type: "tool-input-available",
            toolCallId: id,
            toolName: "bash",
            input: { command: `run ${id}` },
          },
        ];
      }
      if (state === "available" && rng.chance(0.4)) {
        tool.state = "approval";
        return [
          {
            type: "tool-approval-request",
            toolCallId: id,
            approvalId: `ok-${id}`,
          },
        ];
      }
      tool = undefined;
      if (state === "approval" && rng.chance(0.4))
        return [{ type: "tool-output-denied", toolCallId: id }];
      return rng.chance(0.3)
        ? [{ type: "tool-output-error", toolCallId: id, errorText: "Failed" }]
        : [
            {
              type: "tool-output-available",
              toolCallId: id,
              output: { success: true, exitCode: 0, stdout: id, stderr: "" },
            },
          ];
    }
    const id = `p${part++}`;
    return rng.pick<() => UIMessageChunk[]>([
      () => {
        text = id;
        return [{ type: "text-start", id }];
      },
      () => {
        reasoning = id;
        return [{ type: "reasoning-start", id }];
      },
      () => {
        tool = { id: `tool-${nextId++}`, state: "input" };
        return [
          { type: "tool-input-start", toolCallId: tool.id, toolName: "bash" },
        ];
      },
      () => [{ type: "finish-step" }, { type: "start-step" }],
      () => [
        {
          type: "message-metadata",
          messageMetadata: {
            routing: rng.chance(0.5)
              ? { status: "selecting" }
              : {
                  status: "selected",
                  source: "jev",
                  modelId: `model-${part}`,
                  tier: "fast",
                  reason: "Synthetic",
                },
          },
        },
      ],
      () => [
        {
          type: "file",
          url: `https://files.invalid/${id}`,
          mediaType: "image/png",
        },
      ],
    ])();
  };
}

const seen = new Set<string>();

async function runSequence(seed: number) {
  const rng = random(seed);
  const throttle = rng.pick([0, 100]);
  const chats = [createChat("one"), createChat("two")];
  let current = chats[0];
  let answer = createAnswer(rng);
  let first = true;
  const control = createControl();
  const element = () => (
    <Conversations
      key={current.chat.id}
      chat={current.chat}
      control={control}
      throttle={throttle}
    />
  );
  const view = render(element());
  const log: string[] = [];
  const settle = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const begin = () => {
    answer = createAnswer(rng);
    first = true;
  };
  const both = (label: string, index: number) =>
    ["shipped", "reference"].map(
      (name) =>
        [...side(name).querySelectorAll("button")].filter(
          (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
        )[index],
    );
  const count = (label: string) =>
    [...side("shipped").querySelectorAll("button")].filter(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
    ).length;
  const pickIndex = (label: string) =>
    rng.pick(Array.from({ length: count(label) }, (_, i) => i));

  const actions: Record<string, () => void> = {
    keystroke: () => control.rerender(),
    send: () => {
      if (current.stream() || current.chat.status === "submitted") return;
      begin();
      void current.chat.sendMessage({ text: `Question ${nextId++}` });
    },
    stop: () => void current.chat.stop(),
    fail: () => {
      current.stream()?.error(new Error("Connection lost"));
      current.end();
    },
    finish: () => {
      const stream = current.stream();
      stream?.enqueue({ type: "finish" });
      stream?.close();
      current.end();
    },
    retry: () => {
      if (current.stream() || !count("Retry")) return;
      begin();
      const [button] = both("Retry", pickIndex("Retry"));
      const expected = current.chat.messages.length;
      fireEvent.click(button);
      expect(control.lastReload()).toBe(expected);
    },
    edit: () => {
      if (!count("Edit")) return;
      both("Edit", pickIndex("Edit")).forEach((b) => fireEvent.click(b));
    },
    typeEdit: () => {
      const value = `Edited ${nextId++}`;
      ["shipped", "reference"].forEach((name) => {
        const box = side(name).querySelector("textarea");
        if (box) fireEvent.change(box, { target: { value } });
      });
    },
    cancelEdit: () => {
      if (count("Cancel")) both("Cancel", 0).forEach((b) => fireEvent.click(b));
    },
    submitEdit: () => {
      if (current.stream()) return;
      if (!count("Send")) return;
      begin();
      // Both copies share one chat, so submit once and close the other editor.
      fireEvent.click(both("Cancel", 0)[1]);
      fireEvent.click(both("Send", 0)[0]);
    },
    replaceEarlier: () => {
      const at = rng.pick(current.chat.messages.map((_, i) => i));
      current.chat.messages = current.chat.messages.map((message, i) =>
        i === at
          ? { ...message, metadata: { routing: { status: "selecting" } } }
          : message,
      );
    },
    deleteTrailing: () => {
      if (current.stream()) return;
      const keep = rng.pick([1, 2, 3, 4]);
      current.chat.messages = current.chat.messages.slice(0, keep);
    },
    approve: () => {
      const last = current.chat.messages.at(-1);
      for (const part of last?.parts ?? [])
        if ("approval" in part && part.state === "approval-requested")
          void current.chat.addToolApprovalResponse({
            id: part.approval!.id,
            approved: rng.chance(0.5),
          });
    },
    toolOutput: () => {
      const last = current.chat.messages.at(-1);
      const part = last?.parts.find((p) => p.type === "tool-bash");
      if (part && "toolCallId" in part)
        void current.chat.addToolOutput({
          tool: "bash" as never,
          toolCallId: part.toolCallId,
          output: { success: true, exitCode: 0, stdout: "local" } as never,
        });
    },
    switchChat: () => {
      if (current.stream() || current.chat.status === "submitted") return;
      current = current === chats[0] ? chats[1] : chats[0];
      view.rerender(element());
    },
  };

  for (let step = 0; step < STEPS; step++) {
    const stream = current.stream();
    let name: string;
    if (stream && rng.chance(0.7)) {
      const chunks = answer(first);
      first = false;
      name = chunks.map((chunk) => chunk.type).join("+");
      act(() => chunks.forEach((chunk) => stream.enqueue(chunk)));
    } else {
      name = rng.pick([...Object.keys(actions), "send", "send", "keystroke"]);
      act(() => actions[name]());
    }
    log.push(name);
    name.split("+").forEach((part) => seen.add(part));
    // Sometimes look while a throttled update is still waiting.
    await settle(rng.pick([0, 0, 40, 150]));
    if (rng.chance(0.3)) {
      act(() => control.rerender());
      log.push("(rerender)");
    }
    expect(
      visible("shipped"),
      `seed ${seed}, throttle ${throttle}: ${log.join(", ")}`,
    ).toBe(visible("reference"));
    seen.add(`status:${current.chat.status}`);
  }
  view.unmount();
}

beforeEach(() => {
  vi.useFakeTimers();
  nextId = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("shows the same conversation as one that renders every message, after every step", async () => {
  for (let seed = 0; seed < SEEDS; seed++) await runSequence(seed);
  // The generator must actually reach the states this test is about.
  expect([...seen]).toEqual(
    expect.arrayContaining([
      "text-delta",
      "reasoning-delta",
      "tool-input-available",
      "tool-output-available",
      "tool-output-error",
      "tool-approval-request",
      "tool-output-denied",
      "message-metadata",
      "retry",
      "submitEdit",
      "approve",
      "stop",
      "fail",
      "switchChat",
      "status:submitted",
      "status:streaming",
      "status:ready",
      "status:error",
    ]),
  );
}, 120_000);
