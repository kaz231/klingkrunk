import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { listProjectBlackboardExamples } from "../api/workflows.js";
import AddContextButton from "./AddContextButton.svelte";
import {
  buildBlackboardTree,
  SUB_WORKFLOW_TRIGGER_KIND,
} from "./blackboardContext.js";
import BlackboardContextDialog from "./BlackboardContextDialog.svelte";
import PlaceholderWarning from "./PlaceholderWarning.svelte";

vi.mock("../api/workflows.js", () => ({
  listProjectBlackboardExamples: vi.fn(),
}));

const listExamplesMock = /** @type {import("vitest").Mock} */ (
  listProjectBlackboardExamples
);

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
  vi.clearAllMocks();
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

  it("loads examples on open, opens preview dialog with up to 3 Markdown examples, and disables empty keys with tooltip", async () => {
    listExamplesMock.mockResolvedValue({
      "task.key": ["SF-12", "SF-11"],
      "task.description": [
        "### Summary\n\nFix **timeout** in `auth.rs`",
        "- Add unit test\n- Verify [docs](https://example.com)",
        "Third example value",
        "Fourth example should be truncated",
      ],
      "workflow.pr_url": [],
    });

    render(BlackboardContextDialog, {
      props: {
        open: true,
        tree: sampleTree,
        projectId: 42,
        onAdd: vi.fn(),
        onClose: vi.fn(),
      },
    });

    await waitFor(() => {
      expect(listExamplesMock).toHaveBeenCalledWith(42);
      const descPreviewBtn = /** @type {HTMLButtonElement} */ (
        screen.getByTestId("blackboard-preview-task.description")
      );
      expect(descPreviewBtn.disabled).toBe(false);
    });

    // Keys without examples have disabled spectacle buttons and explanatory tooltip
    const missingBtn = /** @type {HTMLButtonElement} */ (
      screen.getByTestId("blackboard-preview-workflow.pr_url")
    );
    expect(missingBtn.disabled).toBe(true);

    const tooltipWrapper = screen.getByTestId(
      "blackboard-preview-tooltip-wrapper-workflow.pr_url",
    );
    await fireEvent.mouseEnter(tooltipWrapper);
    const tooltip = screen.getByTestId(
      "blackboard-preview-tooltip-workflow.pr_url",
    );
    expect(tooltip.textContent).toContain(
      "No example exists from recent workflow executions.",
    );

    // Clicking enabled spectacle button opens secondary preview dialog with up to 3 Markdown examples
    await fireEvent.click(
      screen.getByTestId("blackboard-preview-task.description"),
    );

    const previewDialog = screen.getByTestId("blackboard-examples-dialog");
    expect(previewDialog).toBeTruthy();
    expect(
      within(previewDialog).getByTestId("blackboard-examples-key").textContent,
    ).toContain("{task.description}");

    expect(
      within(previewDialog).getByTestId("blackboard-example-item-0"),
    ).toBeTruthy();
    expect(
      within(previewDialog).getByTestId("blackboard-example-item-1"),
    ).toBeTruthy();
    expect(
      within(previewDialog).getByTestId("blackboard-example-item-2"),
    ).toBeTruthy();
    expect(
      within(previewDialog).queryByTestId("blackboard-example-item-3"),
    ).toBeNull();

    // Verify MarkdownContent rendered HTML elements rather than raw syntax
    const firstItem = within(previewDialog).getByTestId(
      "blackboard-example-item-0",
    );
    expect(firstItem.querySelector("h3")?.textContent).toBe("Summary");
    expect(firstItem.querySelector("strong")?.textContent).toBe("timeout");
    expect(firstItem.querySelector("code")?.textContent).toBe("auth.rs");

    const secondItem = within(previewDialog).getByTestId(
      "blackboard-example-item-1",
    );
    expect(secondItem.querySelector("ul")).toBeTruthy();
    expect(secondItem.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com",
    );

    // Closing preview dialog leaves primary BlackboardContextDialog open
    await fireEvent.click(
      within(previewDialog).getByTestId("blackboard-examples-close"),
    );
    expect(screen.queryByTestId("blackboard-examples-dialog")).toBeNull();
    expect(screen.getByTestId("blackboard-context-dialog")).toBeTruthy();
  });

  it("keeps placeholder selection functional when example loading fails or returns empty", async () => {
    listExamplesMock.mockRejectedValueOnce(new Error("DB unavailable"));
    const onAdd = vi.fn();
    const onClose = vi.fn();

    render(BlackboardContextDialog, {
      props: {
        open: true,
        tree: sampleTree,
        projectId: 7,
        onAdd,
        onClose,
      },
    });

    await waitFor(() => {
      expect(listExamplesMock).toHaveBeenCalledWith(7);
    });

    const previewBtn = /** @type {HTMLButtonElement} */ (
      screen.getByTestId("blackboard-preview-task.key")
    );
    expect(previewBtn.disabled).toBe(true);

    await fireEvent.click(screen.getByTestId("blackboard-leaf-task.key"));
    const addBtn = /** @type {HTMLButtonElement} */ (
      screen.getByTestId("blackboard-add-confirm")
    );
    expect(addBtn.disabled).toBe(false);
    await fireEvent.click(addBtn);
    expect(onAdd).toHaveBeenCalledWith("task.key");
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
  it("passes projectId to BlackboardContextDialog and appends selected placeholder", async () => {
    listExamplesMock.mockResolvedValue({
      "task.key": ["SF-99"],
    });
    const onAppend = vi.fn();
    const tree = buildBlackboardTree({ steps: [], stepIndex: 0 });

    render(AddContextButton, {
      props: { tree, projectId: 19, value: "Implement", onAppend },
    });

    await fireEvent.click(screen.getByTestId("add-context-button"));

    await waitFor(() => {
      expect(listExamplesMock).toHaveBeenCalledWith(19);
      const previewBtn = /** @type {HTMLButtonElement} */ (
        screen.getByTestId("blackboard-preview-task.key")
      );
      expect(previewBtn.disabled).toBe(false);
    });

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

    await rerender({
      value: "Fix {task.key} ({task.key.lowercase}) on {workflow.branch}",
      tree,
    });
    expect(screen.queryByTestId("unresolved-placeholder-warning")).toBeNull();
  });

  it("allows selecting task.key.lowercase from the context picker", async () => {
    const onAdd = vi.fn();
    const onClose = vi.fn();
    const tree = buildBlackboardTree({ steps: [], stepIndex: 0 });

    render(BlackboardContextDialog, {
      props: { open: true, tree, onAdd, onClose },
    });

    await fireEvent.click(
      screen.getByTestId("blackboard-leaf-task.key.lowercase"),
    );
    expect(screen.getByTestId("blackboard-selected-preview").textContent).toBe(
      "{task.key.lowercase}",
    );

    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    expect(onAdd).toHaveBeenCalledWith("task.key.lowercase");
    expect(onClose).toHaveBeenCalledTimes(1);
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
