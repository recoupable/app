// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import UnlockProCard from "@/components/Sidebar/UnlockProCard";

const startCheckout = vi.fn();
vi.mock("@/hooks/useUpgradeCheckout", () => ({
  useUpgradeCheckout: () => ({ startCheckout }),
}));
vi.mock("../Icon", () => ({ default: () => null }));

const trialButton = () =>
  screen.getByRole("button", { name: /Start Free Trial/ }) as HTMLButtonElement;

describe("UnlockProCard", () => {
  afterEach(() => {
    cleanup();
    startCheckout.mockReset();
  });

  it("starts the Pro checkout through the shared hook and disables the button while pending", async () => {
    let resolve: () => void = () => undefined;
    startCheckout.mockReturnValue(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    render(<UnlockProCard isMenuOpen />);
    const button = trialButton();
    fireEvent.click(button);
    expect(startCheckout).toHaveBeenCalledWith("pro");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(startCheckout).toHaveBeenCalledTimes(1);
    resolve();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("renders no video while the menu has never opened", () => {
    const { container, rerender } = render(
      <UnlockProCard isMenuOpen={false} />,
    );
    rerender(<UnlockProCard isMenuOpen={false} />);
    expect(container.querySelector("video")).toBeNull();
  });

  it("mounts the video on first open and keeps it through close and reopen", () => {
    const { container, rerender } = render(
      <UnlockProCard isMenuOpen={false} />,
    );
    rerender(<UnlockProCard isMenuOpen />);
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    rerender(<UnlockProCard isMenuOpen={false} />);
    expect(container.querySelector("video")).toBe(video);
    rerender(<UnlockProCard isMenuOpen />);
    expect(container.querySelector("video")).toBe(video);
  });

  it("mounts the video at once when the menu starts open", () => {
    const { container } = render(<UnlockProCard isMenuOpen />);
    expect(container.querySelector("video")).not.toBeNull();
  });

  it("keeps the upgrade button working before and after the video mounts", async () => {
    startCheckout.mockResolvedValue(undefined);
    const { rerender } = render(<UnlockProCard isMenuOpen={false} />);
    fireEvent.click(trialButton());
    await waitFor(() => expect(trialButton().disabled).toBe(false));
    rerender(<UnlockProCard isMenuOpen />);
    fireEvent.click(trialButton());
    await waitFor(() => expect(trialButton().disabled).toBe(false));
    expect(startCheckout).toHaveBeenCalledTimes(2);
  });
});
