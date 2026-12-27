import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVAL_AGENT,
  APPROVAL_DECISION,
  APPROVAL_TOOL,
  type AgentApprovalEvent,
} from "$lib/features/approvals";
import AgentApprovalDialog from "./AgentApprovalDialog.svelte";

const SAMPLE_APPROVAL: AgentApprovalEvent = {
  requestId: "req-abc",
  runId: "5:workflow_step_1",
  agent: APPROVAL_AGENT.AGY,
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

  it("displays Agent Approval request copy and sends custom prompt for exit envelope approvals", async () => {
    const onResolve = vi.fn();
    const { getByTestId, getByText } = render(AgentApprovalDialog, {
      props: {
        open: true,
        approval: {
          requestId: "req-env-1",
          runId: "9:workflow_step_1",
          agent: APPROVAL_AGENT.CLAUDE,
          toolName: APPROVAL_TOOL.EXIT_ENVELOPE,
          target: "Implement",
          preview: "Approve modifying src-tauri/src/db/schema.rs",
          reason: "Paused at AGENTS.md stop condition",
        },
        onResolve,
      },
    });

    expect(getByText("Agent Approval Required")).toBeTruthy();
    expect(getByText("Approval Request")).toBeTruthy();
    expect(getByTestId("approval-dialog-preview").textContent).toContain(
      "Approve modifying src-tauri/src/db/schema.rs",
    );

    const textarea = getByTestId("approval-alternative-prompt");
    await fireEvent.input(textarea, {
      target: { value: "Skip schema migration and document it instead" },
    });
    expect(getByTestId("approval-reject-btn").textContent).toContain(
      "Send Custom Prompt",
    );

    await fireEvent.click(getByTestId("approval-reject-btn"));
    expect(onResolve).toHaveBeenCalledWith({
      requestId: "req-env-1",
      decision: APPROVAL_DECISION.DENY,
      feedback: "Skip schema migration and document it instead",
    });
  });

  it("displays Codex agent label when approval agent is codex", async () => {
    const onResolve = vi.fn();
    const { getByTestId } = render(AgentApprovalDialog, {
      props: {
        open: true,
        approval: {
          ...SAMPLE_APPROVAL,
          requestId: "req-codex-1",
          agent: APPROVAL_AGENT.CODEX,
          toolName: APPROVAL_TOOL.EXIT_ENVELOPE,
          target: "Implement with Codex",
          preview: "Approve schema change?",
        },
        onResolve,
      },
    });

    expect(getByTestId("approval-dialog-agent").textContent).toContain("Codex");

    await fireEvent.click(getByTestId("approval-approve-btn"));
    expect(onResolve).toHaveBeenCalledWith({
      requestId: "req-codex-1",
      decision: APPROVAL_DECISION.ALLOW,
      feedback: null,
    });
  });
});
