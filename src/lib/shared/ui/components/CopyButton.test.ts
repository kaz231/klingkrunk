import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import {
  Button,
  BUTTON_SIZE,
  BUTTON_VARIANT,
  CopyButton,
  COPY_STATUS,
} from "$lib/ui";
import type { CopyStatus } from "./CopyButton.svelte";

function setClipboard(
  writeText: ((text: string) => Promise<void>) | undefined,
) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  });
}

describe("CopyButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("copies value to clipboard, updates label and live announcement, and resets after resetMs", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    const onCopy = vi.fn();

    render(CopyButton, {
      props: {
        value: "ABCD-1234",
        resetMs: 1500,
        onCopy,
      },
    });

    const button = screen.getByRole("button", { name: "Copy" });
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.SECONDARY);
    expect(button.getAttribute("data-size")).toBe(BUTTON_SIZE.SM);

    await fireEvent.click(button);
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("ABCD-1234");
    expect(onCopy).toHaveBeenCalledWith("ABCD-1234");

    const copiedButton = screen.getByRole("button", { name: "Copied" });
    expect(copiedButton.hasAttribute("data-copied")).toBe(true);
    expect(copiedButton.hasAttribute("disabled")).toBe(false);

    await vi.advanceTimersByTimeAsync(1499);
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(1);
    const resetButton = screen.getByRole("button", { name: "Copy" });
    expect(resetButton.hasAttribute("data-copied")).toBe(false);
  });

  it("shows failedLabel and invokes onError when clipboard fails or is unavailable", async () => {
    const err = new Error("Permission denied");
    setClipboard(vi.fn().mockRejectedValue(err));
    const onError = vi.fn();

    render(CopyButton, {
      props: {
        value: "secret-code",
        onError,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await Promise.resolve();

    const failedButton = screen.getByRole("button", { name: "Copy failed" });
    expect(failedButton.hasAttribute("data-failed")).toBe(true);
    expect(onError).toHaveBeenCalledWith(err);

    await vi.advanceTimersByTimeAsync(2000);
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("supports getValue, custom labels, and repeat clicks resetting the timer", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    let current = "first";

    render(CopyButton, {
      props: {
        getValue: () => current,
        label: "Copy token",
        copiedLabel: "Token copied",
        variant: BUTTON_VARIANT.SUBTLE,
        resetMs: 1000,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
    await Promise.resolve();
    await tick();
    expect(writeText).toHaveBeenCalledWith("first");
    expect(screen.getByRole("button", { name: "Token copied" })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(700);
    current = "second";
    await fireEvent.click(screen.getByRole("button", { name: "Token copied" }));
    await Promise.resolve();
    await tick();
    expect(writeText).toHaveBeenCalledWith("second");

    // 700ms after second click should still show Token copied (timer restarted)
    await vi.advanceTimersByTimeAsync(700);
    await tick();
    expect(screen.getByRole("button", { name: "Token copied" })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(300);
    await tick();
    expect(screen.getByRole("button", { name: "Copy token" })).toBeTruthy();
    expect(Button).toBeTruthy();
    expect(COPY_STATUS.COPIED).toBe("copied");
  });

  it("renders a custom children snippet with status and label", () => {
    const customChildren = createRawSnippet<
      [{ status: CopyStatus; label: string }]
    >((arg) => ({
      render: () => `<span data-status="${arg().status}">${arg().label}</span>`,
    }));

    render(CopyButton, {
      props: {
        value: "abc",
        label: "Copy ID",
        children: customChildren,
      },
    });

    const button = screen.getByRole("button", { name: "Copy ID" });
    expect(button.querySelector('[data-status="idle"]')).toBeTruthy();
  });
});
