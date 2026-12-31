import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "../route";
const fetcher = vi.fn();
beforeEach(() => {
  vi.stubEnv("SITES_API_URL", "https://api.example.test");
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  fetcher.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const list = (query: string) =>
  GET(
    new Request(`http://localhost/api/sites${query}`, {
      headers: { authorization: "Bearer account-token" },
    }),
  );
const urls = () => fetcher.mock.calls.map(([url]) => url);
it("asks once when the API has the short list", async () => {
  fetcher.mockResolvedValue(Response.json({ sites: [] }));
  expect((await list("?view=summary&artistId=a")).status).toBe(200);
  expect(urls()).toEqual([
    "https://api.example.test/api/sites?view=summary&artistId=a",
  ]);
});
it("loads the full list when an older API rejects the view", async () => {
  fetcher
    .mockResolvedValueOnce(
      Response.json({ error: "Invalid site input" }, { status: 400 }),
    )
    .mockResolvedValueOnce(Response.json({ sites: [{ id: "one" }] }));
  const response = await list("?view=summary&organizationId=o&artistId=a");
  expect(await response.json()).toEqual({ sites: [{ id: "one" }] });
  expect(urls()[1]).toBe(
    "https://api.example.test/api/sites?organizationId=o&artistId=a",
  );
  expect(fetcher.mock.calls[1][1].headers.get("authorization")).toBe(
    "Bearer account-token",
  );
});
it.each([
  ["works", () => undefined],
  ["never finishes", () => new Promise<void>(() => {})],
  ["fails", () => Promise.reject(new Error("closed"))],
])("still falls back when releasing the refusal %s", async (_name, release) => {
  const cancel = vi.fn(release);
  fetcher
    .mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), { status: 400 }),
    )
    .mockImplementationOnce(async () => {
      expect(cancel).toHaveBeenCalledOnce();
      return Response.json({ sites: [{ id: "one" }] });
    });
  const response = await list("?view=summary");
  expect(await response.json()).toEqual({ sites: [{ id: "one" }] });
});
it("ends in the API's own 400 when the input is invalid without the view", async () => {
  fetcher
    .mockResolvedValueOnce(
      Response.json({ error: "Invalid site input" }, { status: 400 }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: "Bad artist" }, { status: 400 }),
    );
  const response = await list("?view=summary&artistId=bad");
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Bad artist" });
  expect(urls()).toEqual([
    "https://api.example.test/api/sites?view=summary&artistId=bad",
    "https://api.example.test/api/sites?artistId=bad",
  ]);
});
it.each([401, 403, 503])("does not ask again after a %i", async (status) => {
  fetcher.mockResolvedValue(Response.json({ error: "No" }, { status }));
  expect((await list("?view=summary")).status).toBe(status);
  expect(fetcher).toHaveBeenCalledOnce();
});
it.each([
  "?view=sumary",
  "?view=full",
  "?view=",
  "?view=summary&view=summary",
  "?view=summary&view=full",
  "?artistId=bad",
])("passes on the API's 400 for %s without asking again", async (query) => {
  fetcher.mockResolvedValue(
    Response.json({ error: "Invalid site input" }, { status: 400 }),
  );
  const response = await list(query);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid site input" });
  expect(urls()).toEqual([`https://api.example.test/api/sites${query}`]);
});
