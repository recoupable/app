// @vitest-environment jsdom
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import SiteEditor from "../SiteEditor";
import SitesIndex from "../SitesIndex";
const m = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/hooks/useSitesRequest", () => ({
  useSitesRequest: () => m.request,
}));
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({ ready: true, authenticated: true }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/providers/OrganizationProvider", () => ({
  useOrganization: () => ({ selectedOrgId: "org", isInitialized: true }),
}));
vi.mock("@/providers/ArtistProvider", () => ({
  useArtistProvider: () => ({
    selectedArtist: { account_id: "artist", name: "Artist" },
  }),
}));
vi.mock("@/providers/UserProvder", () => ({
  useUserProvider: () => ({ userData: { account_id: "account" } }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
async function html(site: object) {
  m.request.mockResolvedValue({ sites: [site] });
  const { container, getByRole, unmount } = render(
    <QueryClientProvider client={new QueryClient()}>
      <SitesIndex />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(container.querySelector("article")).toBeTruthy());
  const page = container.innerHTML;
  fireEvent.click(getByRole("button", { name: "Delete Album" }));
  const confirmation = getByRole("alertdialog").outerHTML;
  unmount();
  // React numbers generated ids across renders.
  return (page + confirmation).replace(/radix-[^"\s]+/g, "radix-id");
}
const base = {
  id: "site",
  name: "Album",
  updated_at: "2026-12-01T12:00:00+00:00",
};
const image = { url: "https://a.test/1.webp", type: "image" };
const design = {
  background: "#112233",
  foreground: "#eeeeee",
  headline: "Hello",
};
const noDesign = { background: null, foreground: null, headline: null };
const code = { html: "<main></main>", css: "", javascript: "" };
const full = { ...base, assets: [], draft: null, published: null };
const short = { ...base, assets: [], draft: null, published: false };
it("requests the short list for the selected workspace and artist", async () => {
  await html(short);
  expect(m.request).toHaveBeenCalledExactlyOnceWith(
    "/api/sites?view=summary&organizationId=org&artistId=artist",
  );
});
it.each([
  ["no draft or artwork", {}, {}, ["Album", "Draft"]],
  [
    "a draft and no artwork",
    { draft: { design: { ...design, experience: code } } },
    { draft: { design } },
    ["Hello", "rgb(17, 34, 51)", "Draft"],
  ],
  [
    "artwork after audio",
    {
      assets: [
        { url: "https://a.test/a.mp3", name: "song", type: "audio" },
        { ...image, name: "cover" },
        { ...image, url: "https://a.test/2.webp", name: "back" },
      ],
      draft: { design },
    },
    { assets: [image], draft: { design } },
    ["https://a.test/1.webp"],
  ],
  [
    "a published draft",
    {
      draft: { design },
      published: { design },
      published_at: "2026-12-01T00:00:00+00:00",
    },
    { draft: { design }, published: true },
    ["Published", "Its published page will go offline"],
  ],
  [
    "a headline missing from an old draft",
    { draft: { design: { background: "#112233" } } },
    { draft: { design: { ...noDesign, background: "#112233" } } },
    ["Album", "rgb(17, 34, 51)"],
  ],
  ["a null design", { draft: { design: null } }, {}, ["Album"]],
  ["a draft from before designs", { draft: { name: "Old" } }, {}, ["Album"]],
])(
  "shows the same page from full and short sites with %s",
  async (_, fullPart, shortPart, expected) => {
    const page = await html({ ...full, ...fullPart });
    for (const text of expected) expect(page).toContain(text);
    expect(await html({ ...short, ...shortPart })).toBe(page);
  },
);
it("opens the full site from the short list, then deletes it from the list", async () => {
  let sites: object[] = [{ ...short, draft: { design } }];
  const site = {
    ...full,
    brief: "Brief",
    release_url: "",
    revision: 7,
    draft: {
      name: "Album",
      releaseUrl: "",
      assets: [],
      design: { ...design, experience: { ...code, html: "<p>full code</p>" } },
    },
  };
  m.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      sites = [];
      return { deleted: true };
    }
    return path === "/api/sites/site" ? { site } : { sites };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ configured: false, redirectUri: null })),
  );
  const client = new QueryClient();
  const show = (page: React.ReactNode) =>
    render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
  const list = show(<SitesIndex />);
  const card = await screen.findByRole("link", { name: /Album/ });
  expect(card.getAttribute("href")).toBe("/sites/site");
  list.unmount();
  const editor = show(<SiteEditor id="site" />);
  const preview = await screen.findByTitle("Album draft preview");
  expect(preview.getAttribute("srcdoc")).toContain("full code");
  editor.unmount();
  show(<SitesIndex />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete Album" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete site" }));
  await screen.findByText("Create your first site");
  const [, init] = m.request.mock.calls.find(([, i]) => i?.method === "PATCH")!;
  expect(JSON.parse(init.body)).toEqual({ action: "delete", revision: 7 });
});
