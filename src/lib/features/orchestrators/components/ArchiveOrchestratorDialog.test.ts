import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import ArchiveOrchestratorDialog from "./ArchiveOrchestratorDialog.svelte";

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

describe("ArchiveOrchestratorDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const orchestrator = {
    id: 42,
    parent_issue_key: "SF-100",
    parent_issue_summary: "Parent Feature",
  };

  it("renders unchecked force checkbox by default and confirms with force flag", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(ArchiveOrchestratorDialog, {
      open: true,
      orchestrator,
      onConfirm,
      onClose,
    });

    const dialog = screen.getByRole("dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(screen.getByText("SF-100")).toBeTruthy();

    const checkbox = screen.getByTestId(
      "archive-orchestrator-force-checkbox",
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));
    expect(onConfirm).toHaveBeenCalledWith(orchestrator, false);
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("shows error when dirty worktree fails without force and allows retrying with force checked", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Worktree 'wt-1' contains modified or untracked files"),
      )
      .mockResolvedValueOnce(undefined);
    const onClose = vi.fn();

    const { rerender } = render(ArchiveOrchestratorDialog, {
      open: true,
      orchestrator,
      onConfirm,
      onClose,
    });

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));

    const errAlert = await screen.findByTestId("archive-orchestrator-error");
    expect(errAlert.textContent).toContain(
      "Worktree 'wt-1' contains modified or untracked files",
    );
    expect(onClose).not.toHaveBeenCalled();

    const checkbox = screen.getByTestId(
      "archive-orchestrator-force-checkbox",
    ) as HTMLInputElement;
    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));
    expect(onConfirm).toHaveBeenLastCalledWith(orchestrator, true);
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    // Reopening resets force checkbox and clears error
    await rerender({ open: false, orchestrator, onConfirm, onClose });
    await rerender({ open: true, orchestrator, onConfirm, onClose });
    expect(
      (
        screen.getByTestId(
          "archive-orchestrator-force-checkbox",
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
    expect(screen.queryByTestId("archive-orchestrator-error")).toBeNull();
  });

  it("disables controls and blocks closing while archiving is in progress", async () => {
    let resolveArchive!: () => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveArchive = resolve;
        }),
    );
    const onClose = vi.fn();

    render(ArchiveOrchestratorDialog, {
      open: true,
      orchestrator,
      onConfirm,
      onClose,
    });

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));

    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("closedby")).toBe("none");
    expect(
      screen
        .getByRole("button", { name: "Close dialog" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByTestId("archive-orchestrator-cancel")
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByTestId("archive-orchestrator-confirm")
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByTestId("archive-orchestrator-force-checkbox")
        .hasAttribute("disabled"),
    ).toBe(true);

    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    resolveArchive();
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
