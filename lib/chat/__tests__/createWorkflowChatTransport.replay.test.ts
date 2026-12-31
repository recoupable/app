// @vitest-environment jsdom
import type { UIMessage, UIMessageChunk } from "ai";
import { WorkflowChatTransport } from "@workflow/ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createWorkflowChatTransport } from "@/lib/chat/createWorkflowChatTransport";

const chunks: UIMessageChunk[] = [
  { type: "start", messageId: "answer" },
  { type: "text-start", id: "0" },
  ...Array.from({ length: 500 }, (_, index) => ({
    type: "text-delta" as const,
    id: "0",
    delta: `${index} `,
  })),
  { type: "text-end", id: "0" },
  { type: "finish" },
];

const sse = (from: number, to: number) =>
  chunks
    .slice(from, to)
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("");

const transport = () =>
  createWorkflowChatTransport({
    baseUrl: "https://recoup.invalid",
    getIds: () => ({ sessionId: "session", chatId: "chat" }),
    getAccessToken: async () => "synthetic",
  });

const startIndexes = (request: ReturnType<typeof vi.fn>) =>
  request.mock.calls.map(([input]) =>
    new URL(String(input)).searchParams.get("startIndex"),
  );

const readAll = async (stream: ReadableStream<UIMessageChunk>) => {
  const received: UIMessageChunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return received;
    received.push(value);
  }
};

let timers: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  timers = vi.spyOn(globalThis, "setTimeout");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("replays a buffered answer in order without a clamped timer per chunk", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(sse(0, chunks.length))),
  );
  const stream = await transport().reconnectToStream({ chatId: "chat" });
  expect(await readAll(stream!)).toEqual(chunks);
  expect(timers).not.toHaveBeenCalled();
});

it("ends a one-chunk replay without waiting for a frame, even after a slow response", async () => {
  // No frame is ever delivered, so a stream held for one would never end.
  const frame = vi.fn(() => 1);
  vi.stubGlobal("requestAnimationFrame", frame);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(`data: ${JSON.stringify({ type: "finish" })}\n\n`);
    }),
  );
  const stream = await transport().reconnectToStream({ chatId: "chat" });
  expect(await readAll(stream!)).toEqual([{ type: "finish" }]);
  expect(frame).not.toHaveBeenCalled();
});

it.each([0.1, 0.5, 0.9])(
  "resumes a replay dropped at %s from the exact chunk index",
  async (fraction) => {
    const cut = Math.floor(chunks.length * fraction);
    const request = vi
      .fn()
      .mockImplementationOnce(async () => new Response(sse(0, cut)))
      .mockImplementationOnce(
        async () => new Response(sse(cut, chunks.length)),
      );
    vi.stubGlobal("fetch", request);
    const stream = await transport().reconnectToStream({ chatId: "chat" });
    expect(await readAll(stream!)).toEqual(chunks);
    expect(startIndexes(request)).toEqual(["0", String(cut)]);
  },
);

it("leaves a sent message on the package's own path, chunk for chunk", async () => {
  const cut = 200;
  const request = vi
    .fn()
    .mockImplementationOnce(
      async () =>
        new Response(sse(0, cut), {
          headers: { "x-workflow-run-id": "run" },
        }),
    )
    .mockImplementationOnce(async () => new Response(sse(cut, chunks.length)));
  vi.stubGlobal("fetch", request);
  const packageSend = vi.spyOn(WorkflowChatTransport.prototype, "sendMessages");
  const stream = await transport().sendMessages({
    chatId: "chat",
    messages: [],
    trigger: "submit-message",
    messageId: undefined,
    abortSignal: undefined,
  });
  expect(await readAll(stream)).toEqual(chunks);
  expect(startIndexes(request)).toEqual([null, String(cut)]);
  expect(packageSend).toHaveBeenCalledOnce();
});

it("stops mid-replay with the abort reason and delivers nothing further", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(sse(0, chunks.length))),
  );
  const stop = new AbortController();
  const stream = await transport().reconnectToStream({
    chatId: "chat",
    abortSignal: stop.signal,
  });
  const reader = stream!.getReader();
  for (let index = 0; index < 50; index++) await reader.read();
  stop.abort(new DOMException("Stopped", "AbortError"));
  // At most the chunks already queued between the two streams may still arrive.
  await expect(
    (async () => {
      for (let index = 0; index < 5; index++) await reader.read();
    })(),
  ).rejects.toMatchObject({ name: "AbortError", message: "Stopped" });
});

it.each([
  ["missing", undefined],
  ["no longer an async generator", async () => new ReadableStream()],
])(
  "replays through the package itself when its generator is %s",
  async (_shape, replacement) => {
    // Stand-in for a changed package: its public method still works, but the
    // private one this app would like to use does not.
    const { reconnectToStream } = WorkflowChatTransport.prototype;
    const original = Reflect.get(
      WorkflowChatTransport.prototype,
      "reconnectToStreamIterator",
    );
    const packageReconnect = vi
      .spyOn(WorkflowChatTransport.prototype, "reconnectToStream")
      .mockImplementation(function (
        this: WorkflowChatTransport<UIMessage>,
        options,
      ) {
        Reflect.set(this, "reconnectToStreamIterator", original);
        return reconnectToStream.call(this, options);
      });
    Reflect.set(
      WorkflowChatTransport.prototype,
      "reconnectToStreamIterator",
      replacement,
    );
    try {
      const cut = 250;
      const request = vi
        .fn()
        .mockImplementationOnce(async () => new Response(sse(0, cut)))
        .mockImplementationOnce(
          async () => new Response(sse(cut, chunks.length)),
        );
      vi.stubGlobal("fetch", request);
      const stream = await transport().reconnectToStream({ chatId: "chat" });
      expect(await readAll(stream!)).toEqual(chunks);
      expect(startIndexes(request)).toEqual(["0", String(cut)]);
      expect(packageReconnect).toHaveBeenCalledOnce();
    } finally {
      Reflect.set(
        WorkflowChatTransport.prototype,
        "reconnectToStreamIterator",
        original,
      );
    }
  },
);
