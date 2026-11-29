import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const apiMocks = vi.hoisted(() => ({
  deleteTask: vi.fn(),
}));

vi.mock("./api/tasks.js", () => ({
  deleteTask: apiMocks.deleteTask,
}));

import DeleteTaskDialog from "./DeleteTaskDialog.svelte";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleTask = {
  id: 7,
  issue_key: "SF-77",
  issue_summary: "Prevent premature modal close",
  worktree_name: "feat-sf-77",
  worktree_path: "/tmp/wt-77",
};

describe("DeleteTaskDialog", () => {
  it("sets closedby=none and blocks Escape/close while deleting is in progress, then closes cleanly on completion", async () => {
    const pendingDelete = createDeferred();
    apiMocks.deleteTask.mockReturnValueOnce(pendingDelete.promise);

    const onDeleted = vi.fn();
    const onClose = vi.fn();

    render(DeleteTaskDialog, {
      props: {
        open: true,
        task: sampleTask,
        onDeleted,
        onClose,
      },
    });
    await flushUi();

    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("closedby")).toBe("any");

    await fireEvent.click(screen.getByRole("button", { name: "Delete Task" }));
    await flushUi();

    expect(dialog.getAttribute("closedby")).toBe("none");
    expect(
      screen
        .getByRole("button", { name: "Close dialog" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Deleting..." })
        .hasAttribute("disabled"),
    ).toBe(true);

    // Cancel (Escape) and close attempts while deleting must not close the dialog
    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);

    dialog.close();
    await flushUi();
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    pendingDelete.resolve(undefined);
    await flushUi();

    expect(onDeleted).toHaveBeenCalledWith(sampleTask);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
  });

  it("keeps dialog open and displays error when deleteTask rejects, then allows closing", async () => {
    const pendingDelete = createDeferred();
    apiMocks.deleteTask.mockReturnValueOnce(pendingDelete.promise);

    const onDeleted = vi.fn();
    const onClose = vi.fn();

    render(DeleteTaskDialog, {
      props: {
        open: true,
        task: sampleTask,
        onDeleted,
        onClose,
      },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Delete Task" }));
    await flushUi();

    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("closedby")).toBe("none");

    pendingDelete.reject(new Error("dirty worktree"));
    await flushUi();

    expect(screen.getByText(/dirty worktree/)).toBeTruthy();
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("closedby")).toBe("any");
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
