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
  vi.unstubAllGlobals();
});

it("creates an account at the issuer and resumes the same request without approving it", async () => {
  const request = vi
    .fn()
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
  fireEvent.click(
    screen.getByRole("button", { name: "Create a Recoup account" }),
  );
  expect(request).not.toHaveBeenCalled();
  auth.authenticated = true;
  view.rerender(<OAuthConsent {...props} />);
  await screen.findByRole("button", { name: "Allow access" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(
    1,
    "https://api.example/api/accounts",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      body: JSON.stringify({ email: "new@example.test" }),
    }),
  );
  expect(request).toHaveBeenNthCalledWith(
    2,
    "https://api.example/api/oauth/interaction/original",
    expect.objectContaining({ method: "GET" }),
  );
});
