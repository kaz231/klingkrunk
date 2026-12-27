import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import StatusFooter from "./StatusFooter.svelte";
import { PR_POLL_STATUS } from "$lib/features/tasks";

describe("StatusFooter", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders idle PR count singular/plural and polling determinate/indeterminate progress", async () => {
    const { rerender } = render(StatusFooter, {
      prPollStatus: {
        status: "idle",
        completed: 0,
        total: 1,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
    });
    expect(screen.getByText("GitHub: Idle")).toBeTruthy();
    expect(screen.getByText(/· 1 PR$/)).toBeTruthy();

    await rerender({
      prPollStatus: {
        status: "idle",
        completed: 0,
        total: 3,
        lastPolledAtMs: 12345,
        rateLimitedUntilMs: null,
      },
    });
    expect(screen.getByText(/· 3 PRs$/)).toBeTruthy();

    await rerender({
      prPollStatus: {
        status: "polling",
        completed: 0,
        total: 1,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
    });
    const indeterminateBar = screen.getByRole("progressbar", {
      name: "GitHub polling progress",
    });
    expect(indeterminateBar.getAttribute("aria-valuenow")).toBeNull();
    expect(screen.getByText("GitHub: Polling")).toBeTruthy();

    await rerender({
      prPollStatus: {
        status: "polling",
        completed: 2,
        total: 4,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
    });
    const determinateBar = screen.getByRole("progressbar", {
      name: "GitHub polling progress",
    });
    expect(determinateBar.getAttribute("aria-valuenow")).toBe("2");
    expect(determinateBar.getAttribute("aria-valuemax")).toBe("4");
    expect(screen.getByText("GitHub: Polling (2/4)")).toBeTruthy();
  });

  it("runs the 1s footerNow interval strictly while rate_limited and cleans up on exit and unmount", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);

    const oneSecondIntervals: number[] = [];
    const clearedIds: Array<number | undefined> = [];
    const origSetInterval = window.setInterval.bind(window);
    const origClearInterval = window.clearInterval.bind(window);

    vi.spyOn(window, "setInterval").mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      const id = origSetInterval(fn, delay, ...args);
      if (delay === 1_000) oneSecondIntervals.push(id);
      return id;
    }) as typeof window.setInterval);
    vi.spyOn(window, "clearInterval").mockImplementation((id) => {
      clearedIds.push(id);
      return origClearInterval(id);
    });

    const { rerender, unmount } = render(StatusFooter, {
      prPollStatus: {
        status: "idle",
        completed: 0,
        total: 2,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
    });
    expect(oneSecondIntervals).toHaveLength(0);

    await rerender({
      prPollStatus: {
        status: "rate_limited",
        completed: 0,
        total: 2,
        lastPolledAtMs: null,
        rateLimitedUntilMs: 1_010_000,
      },
    });
    expect(oneSecondIntervals).toHaveLength(1);
    expect(screen.getByText(/retry in 10s/)).toBeTruthy();

    await vi.advanceTimersByTimeAsync(3_000);
    await tick();
    expect(screen.getByText(/retry in 7s/)).toBeTruthy();

    // Consecutive rate_limited updates do not recreate the 1s interval
    await rerender({
      prPollStatus: {
        status: "rate_limited",
        completed: 0,
        total: 2,
        lastPolledAtMs: null,
        rateLimitedUntilMs: 1_012_000,
      },
    });
    expect(oneSecondIntervals).toHaveLength(1);

    await rerender({
      prPollStatus: {
        status: "idle",
        completed: 2,
        total: 2,
        lastPolledAtMs: 1_003_000,
        rateLimitedUntilMs: null,
      },
    });
    expect(clearedIds).toContain(oneSecondIntervals[0]);

    await rerender({
      prPollStatus: {
        status: "rate_limited",
        completed: 0,
        total: 2,
        lastPolledAtMs: 1_003_000,
        rateLimitedUntilMs: 1_020_000,
      },
    });
    expect(oneSecondIntervals).toHaveLength(2);

    unmount();
    expect(clearedIds).toContain(oneSecondIntervals[1]);
  });

  it("renders LLM download progress and disables Cancel during verification", async () => {
    const onCancelDownload = vi.fn();
    const { rerender } = render(StatusFooter, {
      llmDownload: {
        modelId: "qwen",
        modelName: "Qwen 7B",
        status: "downloading",
        downloadedBytes: 512,
        totalBytes: 1024,
        error: null,
      },
      onCancelDownload,
    });

    expect(screen.getByText("Downloading Qwen 7B")).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(cancelBtn.hasAttribute("disabled")).toBe(false);
    await fireEvent.click(cancelBtn);
    expect(onCancelDownload).toHaveBeenCalledTimes(1);

    await rerender({
      llmDownload: {
        modelId: "qwen",
        modelName: "Qwen 7B",
        status: "verifying",
        downloadedBytes: 1024,
        totalBytes: 1024,
        error: null,
      },
      onCancelDownload,
    });

    expect(screen.getByText("Verifying Qwen 7B...")).toBeTruthy();
    expect(screen.getByText("100%")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("renders clickable offline button, triggers onRetryPrPoll on click, and clears on recovery", async () => {
    const onRetryPrPoll = vi.fn();
    const { rerender } = render(StatusFooter, {
      prPollStatus: {
        status: PR_POLL_STATUS.OFFLINE,
        completed: 0,
        total: 2,
        lastPolledAtMs: 1_000_000,
        rateLimitedUntilMs: null,
      },
      onRetryPrPoll,
    });

    const offlineBtn = screen.getByRole("button", { name: /GitHub: Offline/ });
    expect(offlineBtn).toBeTruthy();
    await fireEvent.click(offlineBtn);
    expect(onRetryPrPoll).toHaveBeenCalledTimes(1);

    await rerender({
      prPollStatus: {
        status: PR_POLL_STATUS.POLLING,
        completed: 1,
        total: 2,
        lastPolledAtMs: 1_000_000,
        rateLimitedUntilMs: null,
      },
      onRetryPrPoll,
    });
    expect(
      screen.queryByRole("button", { name: /GitHub: Offline/ }),
    ).toBeNull();
    expect(screen.getByText("GitHub: Polling (1/2)")).toBeTruthy();

    await rerender({
      prPollStatus: {
        status: PR_POLL_STATUS.IDLE,
        completed: 2,
        total: 2,
        lastPolledAtMs: 1_005_000,
        rateLimitedUntilMs: null,
      },
      onRetryPrPoll,
    });
    expect(
      screen.queryByRole("button", { name: /GitHub: Offline/ }),
    ).toBeNull();
    expect(screen.getByText("GitHub: Idle")).toBeTruthy();
  });
});
