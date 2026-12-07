import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import WorkflowNodeConfigDrawer from "./WorkflowNodeConfigDrawer.svelte";

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
});

afterEach(() => {
  cleanup();
});

describe("WorkflowNodeConfigDrawer", () => {
  it("renders a step-agnostic title snippet, body children, and close button", async () => {
    const onClose = vi.fn();
    render(WorkflowNodeConfigDrawer, {
      props: {
        open: true,
        onClose,
        title: createRawSnippet(() => ({
          render: () =>
            `<span data-testid="custom-drawer-title">Arbitrary Step</span>`,
        })),
        children: createRawSnippet(() => ({
          render: () =>
            `<div data-testid="custom-drawer-body">Step configuration</div>`,
        })),
      },
    });

    expect(screen.getByTestId("workflow-config-drawer")).toBeTruthy();
    expect(screen.getByTestId("custom-drawer-title").textContent).toBe(
      "Arbitrary Step",
    );
    expect(screen.getByTestId("custom-drawer-body").textContent).toBe(
      "Step configuration",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Close configuration drawer" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
