import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { ToastBanner, TOAST_TYPE } from "$lib/ui";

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
      toast: { id: 1, message: "Model ready", type: TOAST_TYPE.SUCCESS },
      onDismiss,
    });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Model ready");
    expect(status.getAttribute("data-variant")).toBe(TOAST_TYPE.SUCCESS);
    expect(status.className).toContain("border-status-success-border");

    await rerender({
      toast: { id: 2, message: "Download failed", type: TOAST_TYPE.ERROR },
      onDismiss,
    });
    const errorStatus = screen.getByRole("status");
    expect(errorStatus.textContent).toContain("Download failed");
    expect(errorStatus.getAttribute("data-variant")).toBe(TOAST_TYPE.ERROR);
    expect(errorStatus.className).toContain("border-status-danger-border");

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("auto-dismisses after durationMs and resets the timer when a new toast object arrives", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    const { rerender } = render(ToastBanner, {
      toast: { id: 1, message: "First", type: TOAST_TYPE.SUCCESS },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(3000);
    expect(onDismiss).not.toHaveBeenCalled();

    // Fresh toast reference resets the 4500ms timer
    await rerender({
      toast: { id: 2, message: "Second", type: TOAST_TYPE.SUCCESS },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(3000);
    expect(onDismiss).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("auto-dismisses non-persistent link toasts after 9000ms", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    render(ToastBanner, {
      toast: {
        id: 1,
        message: "Link ready",
        type: TOAST_TYPE.SUCCESS,
        linkUrl: "https://example.com/1",
        linkLabel: "Open",
      },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(8999);
    expect(onDismiss).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps persistent toasts open past 9000ms until dismissed manually", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    render(ToastBanner, {
      toast: {
        id: 1,
        message: "Created Jira issue ENG-42.",
        type: TOAST_TYPE.SUCCESS,
        linkUrl: "https://acme.atlassian.net/browse/ENG-42",
        linkLabel: "Open ENG-42",
        persistent: true,
      },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(30000);
    expect(onDismiss).not.toHaveBeenCalled();

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("cancels pending auto-dismiss when replaced by a persistent toast and resumes auto-dismiss for a later non-persistent toast", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    const { rerender } = render(ToastBanner, {
      toast: { id: 1, message: "Transient", type: TOAST_TYPE.SUCCESS },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(3000);
    await rerender({
      toast: {
        id: 2,
        message: "Created GitHub issue #77.",
        type: TOAST_TYPE.SUCCESS,
        linkUrl: "https://github.com/acme/web/issues/77",
        linkLabel: "Open #77",
        durationMs: 1000,
        persistent: true,
      },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(15000);
    expect(onDismiss).not.toHaveBeenCalled();

    await rerender({
      toast: { id: 3, message: "Saved", type: TOAST_TYPE.SUCCESS },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(4499);
    expect(onDismiss).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders a clickable link when linkUrl is a safe HTTP(S) URL and ignores unsafe URLs", async () => {
    const { rerender } = render(ToastBanner, {
      toast: {
        id: 1,
        message: "Created item.",
        type: TOAST_TYPE.SUCCESS,
        linkUrl: "https://acme.atlassian.net/browse/ENG-42",
      },
      onDismiss: vi.fn(),
    });

    const link = screen.getByRole("link", { name: /Open link/ });
    expect(link.getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/ENG-42",
    );

    await rerender({
      toast: {
        id: 2,
        message: "Unsafe",
        type: TOAST_TYPE.SUCCESS,
        linkUrl: "javascript:alert(1)",
        linkLabel: "Bad",
      },
      onDismiss: vi.fn(),
    });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders an in-app action button that dismisses the toast and runs onAction, while preserving manual dismiss", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const onAction = vi.fn();

    render(ToastBanner, {
      toast: {
        id: 1,
        message: "Session expired.",
        type: TOAST_TYPE.ERROR,
        persistent: true,
        actionLabel: "Reconnect",
        onAction,
      },
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(20000);
    expect(onDismiss).not.toHaveBeenCalled();

    const actionBtn = screen.getByRole("button", { name: "Reconnect" });
    await fireEvent.click(actionBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledTimes(1);

    // Manual dismiss button also works independently
    onDismiss.mockClear();
    onAction.mockClear();
    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("keeps non-persistent action-link toasts open for at least 9000ms and ignores incomplete action props", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();

    const { rerender } = render(ToastBanner, {
      toast: {
        id: 1,
        message: "Session expired.",
        type: TOAST_TYPE.ERROR,
        actionLabel: "Reconnect",
        onAction: vi.fn(),
      },
      durationMs: 4500,
      onDismiss,
    });

    await vi.advanceTimersByTimeAsync(8999);
    expect(onDismiss).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);

    await rerender({
      toast: {
        id: 2,
        message: "Missing callback",
        type: TOAST_TYPE.ERROR,
        actionLabel: "Reconnect",
      },
      onDismiss,
    });
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("renders inlineLink text inside message as a safe external link and keeps plain text when URL is missing or invalid", async () => {
    const onDismiss = vi.fn();
    const onAction = vi.fn();

    const { rerender } = render(ToastBanner, {
      toast: {
        id: 1,
        message: "Created GitHub issue #123.",
        type: TOAST_TYPE.SUCCESS,
        inlineLink: {
          text: "#123",
          url: "https://github.com/acme/web/issues/123",
        },
        actionLabel: "Run workflow",
        onAction,
        persistent: true,
      },
      onDismiss,
    });

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Created GitHub issue #123.");
    const link = screen.getByRole("link", { name: "#123" });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/acme/web/issues/123",
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("link", { name: /Open/ })).toBeNull();

    const runBtn = screen.getByRole("button", { name: "Run workflow" });
    await fireEvent.click(runBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledTimes(1);

    await rerender({
      toast: {
        id: 2,
        message: "Created GitHub issue #124.",
        type: TOAST_TYPE.SUCCESS,
        inlineLink: { text: "#124", url: null },
        actionLabel: "Run workflow",
        onAction: vi.fn(),
        persistent: true,
      },
      onDismiss,
    });
    expect(screen.getByRole("status").textContent).toContain(
      "Created GitHub issue #124.",
    );
    expect(screen.queryByRole("link")).toBeNull();

    await rerender({
      toast: {
        id: 3,
        message: "Created GitHub issue #125.",
        type: TOAST_TYPE.SUCCESS,
        inlineLink: { text: "#125", url: "javascript:alert(1)" },
        persistent: true,
      },
      onDismiss,
    });
    expect(screen.getByRole("status").textContent).toContain(
      "Created GitHub issue #125.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});
