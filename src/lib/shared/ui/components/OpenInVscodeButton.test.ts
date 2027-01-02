import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { BUTTON_SIZE, BUTTON_VARIANT, OpenInVscodeButton } from "$lib/ui";

describe("OpenInVscodeButton", () => {
  afterEach(() => {
    cleanup();
  });

  it("checks availability once, opens trimmed path, and prevents duplicate launches while in flight", async () => {
    const checkAvailable = vi.fn().mockResolvedValue(true);
    let resolveLaunch!: () => void;
    const pendingLaunch = new Promise<void>((resolve) => {
      resolveLaunch = resolve;
    });
    const openInVscode = vi.fn().mockReturnValueOnce(pendingLaunch);

    render(OpenInVscodeButton, {
      props: {
        path: "  /tmp/my-repo  ",
        checkAvailable,
        openInVscode,
        "data-testid": "open-vscode-btn",
      },
    });

    const button = await screen.findByRole("button", {
      name: "Open in VS Code",
    });
    expect(checkAvailable).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("data-testid")).toBe("open-vscode-btn");
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.GHOST);
    expect(button.getAttribute("data-size")).toBe(BUTTON_SIZE.ICON_SM);
    expect(button.getAttribute("title")).toBe("Open in VS Code");
    expect(button.querySelector("svg")).toBeTruthy();

    await fireEvent.click(button);
    expect(button.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(button);
    expect(openInVscode).toHaveBeenCalledTimes(1);
    expect(openInVscode).toHaveBeenCalledWith("/tmp/my-repo");

    resolveLaunch();
    await waitFor(() => {
      expect(button.hasAttribute("disabled")).toBe(false);
    });
  });

  it("hides when path is empty/whitespace, unavailable, or checkAvailable rejects", async () => {
    const checkAvailable = vi.fn().mockResolvedValue(true);
    const { rerender } = render(OpenInVscodeButton, {
      props: {
        path: "   ",
        checkAvailable,
        openInVscode: vi.fn(),
      },
    });

    await waitFor(() => {
      expect(checkAvailable).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    await rerender({
      path: "/tmp/valid-path",
      available: false,
      checkAvailable,
      openInVscode: vi.fn(),
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    cleanup();

    const checkRejects = vi.fn().mockRejectedValue(new Error("check failed"));
    render(OpenInVscodeButton, {
      props: {
        path: "/tmp/valid-path",
        checkAvailable: checkRejects,
        openInVscode: vi.fn(),
      },
    });

    await waitFor(() => {
      expect(checkRejects).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();
  });

  it("reports launch errors, uses fallbackError for empty errors, and clears error on retry or path/scope change", async () => {
    const onError = vi.fn();
    const openInVscode = vi
      .fn()
      .mockRejectedValueOnce(new Error("Folder does not exist: /tmp/wt-1"))
      .mockRejectedValueOnce("")
      .mockRejectedValueOnce(new Error("Temporary error"))
      .mockResolvedValueOnce(undefined);

    const { rerender } = render(OpenInVscodeButton, {
      props: {
        path: "/tmp/wt-1",
        available: true,
        openInVscode,
        onError,
        scopeKey: 1,
        fallbackError: "Custom fallback error",
      },
    });

    const button = screen.getByRole("button", { name: "Open in VS Code" });
    await fireEvent.click(button);
    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith(
        "Folder does not exist: /tmp/wt-1",
      );
    });

    // Empty rejection uses fallbackError
    await fireEvent.click(button);
    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith("Custom fallback error");
    });

    // Switching scopeKey clears error even if path is unchanged
    await rerender({
      path: "/tmp/wt-1",
      available: true,
      openInVscode,
      onError,
      scopeKey: 2,
      fallbackError: "Custom fallback error",
    });
    expect(onError).toHaveBeenLastCalledWith("");

    // Retry clears error immediately on launch
    await fireEvent.click(button);
    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith("Temporary error");
    });
    await fireEvent.click(button);
    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith("");
    });
  });

  it("ignores stale failures after path changes and supports custom children", async () => {
    let rejectFirst!: (err: Error) => void;
    const firstPromise = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onError = vi.fn();
    const openInVscode = vi.fn().mockReturnValueOnce(firstPromise);
    const children = createRawSnippet(() => ({
      render: () => "<span>VS Code</span>",
    }));

    const { rerender } = render(OpenInVscodeButton, {
      props: {
        path: "/tmp/wt-1",
        available: true,
        openInVscode,
        onError,
        children,
      },
    });

    const button = screen.getByRole("button", { name: "Open in VS Code" });
    expect(button.textContent).toContain("VS Code");

    await fireEvent.click(button);
    expect(button.hasAttribute("disabled")).toBe(true);

    await rerender({
      path: "/tmp/wt-2",
      available: true,
      openInVscode,
      onError,
      children,
    });
    expect(button.hasAttribute("disabled")).toBe(false);

    rejectFirst(new Error("Stale error"));
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });
});
