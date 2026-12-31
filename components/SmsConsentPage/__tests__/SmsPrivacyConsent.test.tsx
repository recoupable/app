// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SmsPrivacyConsent } from "../SmsPrivacyConsent";

// Rendered as a span so any link still going through next/link is not found.
vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

afterEach(cleanup);

describe("SmsPrivacyConsent", () => {
  it.each([
    ["Terms of Service", "/terms"],
    ["Privacy Policy", "/privacy"],
  ])("opens %s with a plain browser navigation", (name, href) => {
    render(<SmsPrivacyConsent />);

    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  });
});
