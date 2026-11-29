import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import ToastBanner from "./ToastBanner.svelte";

describe("ToastBanner", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders nothing when toast is null and renders success/error variants with dismiss button", async () => {
    const onDismiss = vi.fn();
    const { rerender } = render(ToastBanner, { toast: null, onDismiss });
    expect(screen.queryByRole("status")).toBeNull();

    await rerender({
      toast: { id: 1, message: "Model ready", type: "success" },
      onDismiss,
    });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Model ready");
    expect(status.className).toContain("border-emerald-500/40");

    await rerender({
      toast: { id: 2, message: "Download failed", type: "error" },
      onDismiss,
    });
    const errorStatus = screen.getByRole("status");
    expect(errorStatus.textContent).toContain("Download failed");
    expect(errorStatus.className).toContain("border-rose-500/40");

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("auto-dismisses after durationMs and resets the timer when a new toast object arrives", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    const { rerender } = render(ToastBanner, {
      toast: { id: 1, message: "First", type: "success" },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(3000);
    expect(onDismiss).not.toHaveBeenCalled();

    // Fresh toast reference resets the 4500ms timer
    await rerender({
      toast: { id: 2, message: "Second", type: "success" },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(3000);
    expect(onDismiss).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders a clickable link when linkUrl is a safe HTTP(S) URL and ignores unsafe URLs", async () => {
    const { rerender } = render(ToastBanner, {
      toast: {
        id: 1,
        message: "Created Jira issue ENG-42.",
        type: "success",
        linkUrl: "https://acme.atlassian.net/browse/ENG-42",
        linkLabel: "Open ENG-42",
      },
      onDismiss: vi.fn(),
    });

    const link = screen.getByRole("link", { name: /Open ENG-42/ });
    expect(link.getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/ENG-42",
    );

    await rerender({
      toast: {
        id: 2,
        message: "Unsafe",
        type: "success",
        linkUrl: "javascript:alert(1)",
        linkLabel: "Bad",
      },
      onDismiss: vi.fn(),
    });
    expect(screen.queryByRole("link")).toBeNull();
  });
});
