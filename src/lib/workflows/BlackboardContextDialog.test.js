import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import AddContextButton from "./AddContextButton.svelte";
import {
  buildBlackboardTree,
  SUB_WORKFLOW_TRIGGER_KIND,
} from "./blackboardContext.js";
import BlackboardContextDialog from "./BlackboardContextDialog.svelte";
import PlaceholderWarning from "./PlaceholderWarning.svelte";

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

describe("BlackboardContextDialog", () => {
  const sampleTree = buildBlackboardTree({
    steps: [
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "Run Tests" },
    ],
    stepIndex: 2,
  });

  it("renders expandable tree, disables Add until leaf selected, and emits selected path", async () => {
    const onAdd = vi.fn();
    const onClose = vi.fn();

    render(BlackboardContextDialog, {
      props: { open: true, tree: sampleTree, onAdd, onClose },
    });

    const addBtn = /** @type {HTMLButtonElement} */ (
      screen.getByTestId("blackboard-add-confirm")
    );
    expect(addBtn.disabled).toBe(true);

    // Expand nested step branch
    await fireEvent.click(
      screen.getByTestId("blackboard-branch-steps.implement_1"),
    );
    expect(addBtn.disabled).toBe(true);

    // Select leaf node
    await fireEvent.click(
      screen.getByTestId("blackboard-leaf-steps.implement_1.output"),
    );
    expect(addBtn.disabled).toBe(false);
    expect(screen.getByTestId("blackboard-selected-preview").textContent).toBe(
      "{steps.implement_1.output}",
    );

    // Confirm add
    await fireEvent.click(addBtn);
    expect(onAdd).toHaveBeenCalledWith("steps.implement_1.output");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows empty state when no blackboard items apply", () => {
    render(BlackboardContextDialog, {
      props: { open: true, tree: [], onAdd: vi.fn(), onClose: vi.fn() },
    });

    expect(screen.getByTestId("blackboard-tree-empty")).toBeTruthy();
    const addBtn = /** @type {HTMLButtonElement} */ (
      screen.getByTestId("blackboard-add-confirm")
    );
    expect(addBtn.disabled).toBe(true);
  });

  it("closes on Cancel without invoking onAdd", async () => {
    const onAdd = vi.fn();
    const onClose = vi.fn();

    render(BlackboardContextDialog, {
      props: { open: true, tree: sampleTree, onAdd, onClose },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("AddContextButton", () => {
  it("opens dialog and appends selected placeholder to current field value", async () => {
    const onAppend = vi.fn();
    const tree = buildBlackboardTree({ steps: [], stepIndex: 0 });

    render(AddContextButton, {
      props: { tree, value: "Implement", onAppend },
    });

    await fireEvent.click(screen.getByTestId("add-context-button"));
    await fireEvent.click(screen.getByTestId("blackboard-leaf-task.key"));
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));

    expect(onAppend).toHaveBeenCalledWith("Implement {task.key}");
  });
});

describe("PlaceholderWarning", () => {
  it("renders warning for unresolved placeholders and hides when all resolve", async () => {
    const tree = buildBlackboardTree({ steps: [], stepIndex: 0 });

    const { rerender } = render(PlaceholderWarning, {
      props: { value: "Fix {key} and {steps.missing_1.output}", tree },
    });

    const warning = screen.getByTestId("unresolved-placeholder-warning");
    expect(warning.textContent).toContain("{key}");
    expect(warning.textContent).toContain("{steps.missing_1.output}");

    await rerender({ value: "Fix {task.key} on {workflow.branch}", tree });
    expect(screen.queryByTestId("unresolved-placeholder-warning")).toBeNull();
  });

  it("accepts valid sub-workflow event placeholders without warnings", async () => {
    const subTree = buildBlackboardTree({
      steps: [{ stepType: "create_pull_request", label: "Open PR" }],
      isSubWorkflow: true,
      parentStepIndex: 0,
      triggerKind: SUB_WORKFLOW_TRIGGER_KIND.MERGED,
    });

    const { rerender } = render(PlaceholderWarning, {
      props: {
        value:
          "Merged {steps.pr_merged_event.pr_title}: {steps.pr_merged_event.source_branch} -> {steps.pr_merged_event.target_branch}",
        tree: subTree,
      },
    });
    expect(screen.queryByTestId("unresolved-placeholder-warning")).toBeNull();

    await rerender({
      value: "Bad {steps.code_review_event.output}",
      tree: subTree,
    });
    expect(
      screen.getByTestId("unresolved-placeholder-warning").textContent,
    ).toContain("{steps.code_review_event.output}");
  });
});
