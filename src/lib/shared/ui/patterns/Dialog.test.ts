import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import { Dialog } from "$lib/ui";

function snippet(html: string) {
  return createRawSnippet(() => ({
    render: () => html,
  }));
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Dialog", () => {
  it("opens via showModal, renders title, body, and footer snippets, and closes via close button", async () => {
    const onClose = vi.fn();

    render(Dialog, {
      props: {
        open: true,
        title: "Confirm action",
        onClose,
        children: snippet(`<p data-testid="dialog-body">Are you sure?</p>`),
        footer: snippet(
          `<button type="button" data-testid="footer-ok">Confirm</button>`,
        ),
      },
    });

    const dialog = screen.getByRole("dialog", {
      name: "Confirm action",
    }) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(
      screen.getByRole("heading", { level: 2, name: "Confirm action" }),
    ).toBeTruthy();
    expect(screen.getByTestId("dialog-body").textContent).toBe("Are you sure?");
    expect(screen.getByTestId("footer-ok")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports custom header snippet and custom ariaLabel", () => {
    render(Dialog, {
      props: {
        open: true,
        ariaLabel: "Custom panel",
        header: snippet(`<div data-testid="custom-header">Custom Header</div>`),
        children: snippet(`<div>Body content</div>`),
      },
    });

    expect(screen.getByRole("dialog", { name: "Custom panel" })).toBeTruthy();
    expect(screen.getByTestId("custom-header").textContent).toBe(
      "Custom Header",
    );
  });

  it("prevents closing when preventClose is true", async () => {
    const onClose = vi.fn();

    const { rerender } = render(Dialog, {
      props: {
        open: true,
        title: "Working",
        preventClose: true,
        onClose,
        children: snippet(`<p>Busy</p>`),
      },
    });

    const closeBtn = screen.getByRole("button", {
      name: "Close dialog",
    }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);

    const dialog = screen.getByRole("dialog", {
      name: "Working",
    }) as HTMLDialogElement;
    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await rerender({
      open: false,
      title: "Working",
      preventClose: false,
      onClose,
      children: snippet(`<p>Busy</p>`),
    });
    await tick();
    expect(dialog.open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders fullscreen layout with closerequest semantics when fullscreen is true", async () => {
    const onClose = vi.fn();

    render(Dialog, {
      props: {
        open: true,
        fullscreen: true,
        showCloseButton: false,
        ariaLabel: "Fullscreen review",
        onClose,
        header: snippet(`<div data-testid="fs-header">Header</div>`),
        children: snippet(`<div data-testid="fs-body">Body</div>`),
      },
    });

    const dialog = screen.getByRole("dialog", {
      name: "Fullscreen review",
    }) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("closedby")).toBe("closerequest");
    expect(dialog.className).toContain("h-dvh");
    expect(dialog.className).toContain("max-w-none");
    expect(screen.getByTestId("fs-header")).toBeTruthy();
    expect(screen.getByTestId("fs-body")).toBeTruthy();

    dialog.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores queued async close events after closeDialog or immediate reopen", async () => {
    const onClose = vi.fn();

    const { rerender } = render(Dialog, {
      props: {
        open: true,
        title: "Async close test",
        onClose,
        children: snippet(`<p>Content</p>`),
      },
    });

    const dialog = screen.getByRole("dialog", {
      name: "Async close test",
    }) as HTMLDialogElement;
    dialog.close = function asyncClose(this: HTMLDialogElement) {
      this.open = false;
    };

    await fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender({
      open: false,
      title: "Async close test",
      onClose,
      children: snippet(`<p>Content</p>`),
    });
    await rerender({
      open: true,
      title: "Async close test",
      onClose,
      children: snippet(`<p>Content</p>`),
    });
    await tick();

    // Simulate a late native close event arriving after reopen
    dialog.dispatchEvent(new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
