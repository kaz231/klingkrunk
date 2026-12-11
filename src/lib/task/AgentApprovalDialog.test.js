import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_DECISION } from "../api/index.js";
import AgentApprovalDialog from "./AgentApprovalDialog.svelte";

const SAMPLE_APPROVAL = {
  requestId: "req-abc",
  runId: "5:workflow_step_1",
  agent: "agy",
  toolName: "write_file",
  target: "src-tauri/src/db/schema.rs",
  preview: "ALTER TABLE tasks DROP COLUMN old_col;",
  reason: "Editing protected schema/migration path",
};

describe("AgentApprovalDialog", () => {
  beforeEach(() => {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() {
        this.open = false;
      };
    }
  });

  it("displays agent, tool, target, preview, reason, and approves cleanly", async () => {
    const onResolve = vi.fn();
    const { getByTestId } = render(AgentApprovalDialog, {
      props: {
        open: true,
        approval: SAMPLE_APPROVAL,
        onResolve,
      },
    });

    expect(getByTestId("approval-dialog-agent").textContent).toContain(
      "Antigravity (agy)",
    );
    expect(getByTestId("approval-dialog-tool").textContent).toContain(
      "write_file",
    );
    expect(getByTestId("approval-dialog-target").textContent).toContain(
      "src-tauri/src/db/schema.rs",
    );
    expect(getByTestId("approval-dialog-preview").textContent).toContain(
      "ALTER TABLE tasks DROP COLUMN old_col;",
    );
    expect(getByTestId("approval-dialog-reason").textContent).toContain(
      "Editing protected schema/migration path",
    );

    await fireEvent.click(getByTestId("approval-approve-btn"));
    expect(onResolve).toHaveBeenCalledWith({
      requestId: "req-abc",
      decision: APPROVAL_DECISION.ALLOW,
      feedback: null,
    });
  });

  it("submits alternative instructions when rejecting to redirect the agent", async () => {
    const onResolve = vi.fn();
    const { getByTestId } = render(AgentApprovalDialog, {
      props: {
        open: true,
        approval: SAMPLE_APPROVAL,
        onResolve,
      },
    });

    const textarea = getByTestId("approval-alternative-prompt");
    await fireEvent.input(textarea, {
      target: { value: "Keep old_col and add a new nullable column instead" },
    });

    await fireEvent.click(getByTestId("approval-reject-btn"));
    expect(onResolve).toHaveBeenCalledWith({
      requestId: "req-abc",
      decision: APPROVAL_DECISION.DENY,
      feedback: "Keep old_col and add a new nullable column instead",
    });
  });
});
