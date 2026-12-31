// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import UnlockPro from "@/components/Sidebar/UnlockPro";

const payment = vi.hoisted(() => ({ isSubscribed: false, isLoading: false }));
vi.mock("@/providers/PaymentProvider", () => ({
  usePaymentProvider: () => payment,
}));
vi.mock("@/hooks/useUpgradeCheckout", () => ({
  useUpgradeCheckout: () => ({ startCheckout: vi.fn() }),
}));

describe("UnlockPro", () => {
  afterEach(cleanup);

  it("never renders the video for a subscribed user", () => {
    payment.isSubscribed = true;
    const { container, rerender } = render(<UnlockPro isMenuOpen={false} />);
    rerender(<UnlockPro isMenuOpen />);
    expect(screen.getByText("Recoup Pro: Active")).toBeTruthy();
    expect(container.querySelector("video")).toBeNull();
  });

  it("passes the menu state to the upgrade card", () => {
    payment.isSubscribed = false;
    const { container, rerender } = render(<UnlockPro isMenuOpen={false} />);
    expect(
      screen.getByRole("button", { name: /Start Free Trial/ }),
    ).toBeTruthy();
    expect(container.querySelector("video")).toBeNull();
    rerender(<UnlockPro isMenuOpen />);
    expect(container.querySelector("video")).not.toBeNull();
  });
});
