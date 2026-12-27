import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import ForceArchiveDialog from "./ForceArchiveDialog.svelte";
import type { Task } from "../types.js";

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

describe("ForceArchiveDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const task: Task = {
    id: 1,
    project_id: 1,
    project_name: "KlingKrunk",
    project_path: "/tmp/repo",
    issue_provider: "github",
    issue_repo: "acme/repo",
    issue_key: "SF-42",
    issue_summary: "Archive task",
    issue_status: "Open",
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: null,
    worktree_name: "wt-sf-42",
    worktree_path: "/tmp/wt-sf-42",
    additional_context: null,
    pr_url: null,
    archived_at: null,
    updated_at: "2026-12-01T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    has_in_progress_step: false,
  };

  it("opens, shows task key and error message, and triggers confirm and close callbacks", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(ForceArchiveDialog, {
      open: true,
      task,
      error: "uncommitted changes in src/App.svelte",
      archiving: false,
      onConfirm,
      onClose,
    });

    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    expect(dialog.getAttribute("closedby")).toBe("any");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(screen.getByText("SF-42")).toBeTruthy();
    expect(
      screen.getByText("uncommitted changes in src/App.svelte"),
    ).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", { name: "Force Archive & Remove Worktree" }),
    );
    expect(onConfirm).toHaveBeenCalledWith(task);

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables controls, sets closedby=none, and blocks Escape/close while archiving is in progress", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(ForceArchiveDialog, {
      open: true,
      task,
      error: "dirty",
      archiving: true,
      onConfirm,
      onClose,
    });

    const closeBtn = screen.getByRole("button", { name: "Close dialog" });
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    const confirmBtn = screen.getByRole("button", { name: "Archiving..." });

    expect(closeBtn.hasAttribute("disabled")).toBe(true);
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);
    expect(confirmBtn.hasAttribute("disabled")).toBe(true);

    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    expect(dialog.getAttribute("closedby")).toBe("none");

    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);

    dialog.close();
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await rerender({
      open: true,
      task,
      error: "dirty",
      archiving: false,
      onConfirm,
      onClose,
    });
    expect(dialog.getAttribute("closedby")).toBe("any");
    dialog.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
