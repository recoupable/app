// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OAuthConsent from "../OAuthConsent";

const auth = vi.hoisted(() => ({
  ready: true,
  authenticated: false,
  login: vi.fn(),
  user: { id: "new-user", email: { address: "new@example.test" } },
  getAccessToken: async () => "test-token",
}));
vi.mock("@privy-io/react-auth", () => ({ usePrivy: () => auth }));

afterEach(() => {
  cleanup();
  auth.authenticated = false;
  vi.unstubAllGlobals();
});

it("creates an account at the issuer and resumes the same request without approving it", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ destination: "ChatGPT" }))
    .mockResolvedValueOnce(Response.json({ destination: "ChatGPT" }))
    .mockResolvedValueOnce(
      Response.json({ data: { account_id: "new-account" } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        csrf: "a".repeat(43),
        clientId: "test-client",
        clientName: "Test app",
        clientVerified: false,
        accountId: "12345678-1234-4123-8123-123456789abc",
        context: "personal",
        accessDurationDays: null,
        expiresIn: 300,
        permissions: [{ scope: "mcp:tools", description: "Use Recoup tools" }],
      }),
    );
  vi.stubGlobal("fetch", request);
  const props = {
    issuer: "https://api.example/api/oauth",
    interaction: "original",
  };
  const view = render(<OAuthConsent {...props} />);
  await screen.findByText("Connect Recoup to ChatGPT");
  expect(request).toHaveBeenCalledWith(
    "https://api.example/api/oauth/interaction/original?display=destination",
    expect.objectContaining({ credentials: "include", redirect: "error" }),
  );
  expect(request.mock.calls[0][1].headers).toBeUndefined();
  request.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect(request).not.toHaveBeenCalled();
  auth.authenticated = true;
  view.rerender(<OAuthConsent {...props} />);
  await screen.findByRole("button", { name: "Allow access" });
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenNthCalledWith(
    2,
    "https://api.example/api/accounts",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      body: JSON.stringify({ email: "new@example.test" }),
    }),
  );
  expect(request).toHaveBeenNthCalledWith(
    3,
    "https://api.example/api/oauth/interaction/original",
    expect.objectContaining({ method: "GET" }),
  );
});

it("keeps the generic sign-in prompt when the destination is unknown", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ destination: "Fake app" })),
  );
  render(
    <OAuthConsent issuer="https://api.example/api/oauth" interaction="other" />,
  );
  await screen.findByText("Connect Recoup to this app");
  expect(screen.getByRole("button", { name: "Connect" })).toBeDefined();
});

it.each([
  "Claude",
  "Grokbot",
  "Grok Build",
  "Muse",
  "Hermes",
  "OpenCode",
  "OpenClaw",
  "Codex",
  "Cursor",
])("shows the matching local asset for %s", async (destination) => {
  const local = destination !== "Claude";
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ destination, local })),
  );
  const { container } = render(
    <OAuthConsent issuer="https://api.example/api/oauth" interaction="other" />,
  );
  await screen.findByRole("heading", {
    name: `Connect Recoup to ${destination}`,
  });
  expect(container.querySelector("img")?.getAttribute("src")).toMatch(
    /^\/oauth-clients\/[a-z-]+\.svg$/,
  );
  expect(Boolean(screen.queryByText("Unverified local app"))).toBe(local);
  expect(screen.queryByText("Sign in to review permissions.")).toBeNull();
});
