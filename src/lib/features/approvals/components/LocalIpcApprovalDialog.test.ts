import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVAL_DECISION,
  LOCAL_IPC_RISK_CLASS,
  type LocalIpcApprovalEvent,
} from "../types.js";
import LocalIpcApprovalDialog from "./LocalIpcApprovalDialog.svelte";

const SAMPLE_PROMPT: LocalIpcApprovalEvent = {
  requestId: "ipc-req-1",
  method: "update_workflow",
  riskClass: LOCAL_IPC_RISK_CLASS.DESTRUCTIVE,
  targetProjectId: 3,
  targetWorkflowId: 9,
  summary: "Update workflow 9 ('CI') on project 'Repo' (/tmp/repo)",
  reasons: ["Replaces existing workflow 9 configuration and steps"],
  peerUid: 501,
  clientPid: 4321,
  clientName: "antigravity-mcp",
};

describe("LocalIpcApprovalDialog", () => {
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

  it("renders method, risk class, targets, summary, reasons, client metadata, and resolves Allow", async () => {
    const onResolve = vi.fn();
    const { getByTestId } = render(LocalIpcApprovalDialog, {
      props: {
        open: true,
        approval: SAMPLE_PROMPT,
        queueCount: 2,
        onResolve,
      },
    });

    expect(getByTestId("local-ipc-approval-method").textContent).toContain(
      "update_workflow",
    );
    expect(getByTestId("local-ipc-approval-risk").textContent).toContain(
      "Destructive",
    );
    expect(getByTestId("local-ipc-approval-queue").textContent).toContain(
      "1 of 2 pending",
    );
    expect(getByTestId("local-ipc-approval-summary").textContent).toContain(
      "Update workflow 9 ('CI') on project 'Repo' (/tmp/repo)",
    );
    expect(getByTestId("local-ipc-approval-reasons").textContent).toContain(
      "Replaces existing workflow 9 configuration and steps",
    );
    expect(getByTestId("local-ipc-approval-targets").textContent).toContain(
      "Project #3",
    );
    expect(getByTestId("local-ipc-approval-targets").textContent).toContain(
      "Workflow #9",
    );
    expect(getByTestId("local-ipc-approval-client").textContent).toContain(
      "antigravity-mcp",
    );
    expect(getByTestId("local-ipc-approval-client").textContent).toContain(
      "PID 4321",
    );
    expect(getByTestId("local-ipc-approval-client").textContent).toContain(
      "UID 501",
    );

    await fireEvent.click(getByTestId("local-ipc-approval-allow-btn"));
    expect(onResolve).toHaveBeenCalledWith({
      requestId: "ipc-req-1",
      decision: APPROVAL_DECISION.ALLOW,
      reason: null,
    });
  });

  it("resolves Deny with optional trimmed reason or null when omitted", async () => {
    const onResolve = vi.fn();
    const { getByTestId, rerender } = render(LocalIpcApprovalDialog, {
      props: {
        open: true,
        approval: SAMPLE_PROMPT,
        queueCount: 1,
        onResolve,
      },
    });

    await fireEvent.click(getByTestId("local-ipc-approval-deny-btn"));
    expect(onResolve).toHaveBeenLastCalledWith({
      requestId: "ipc-req-1",
      decision: APPROVAL_DECISION.DENY,
      reason: null,
    });

    await rerender({
      open: true,
      approval: { ...SAMPLE_PROMPT, requestId: "ipc-req-2" },
      queueCount: 1,
      onResolve,
    });

    const input = getByTestId("local-ipc-approval-reason-input");
    await fireEvent.input(input, {
      target: { value: "  Do not overwrite CI workflow  " },
    });
    await fireEvent.click(getByTestId("local-ipc-approval-deny-btn"));
    expect(onResolve).toHaveBeenLastCalledWith({
      requestId: "ipc-req-2",
      decision: APPROVAL_DECISION.DENY,
      reason: "Do not overwrite CI workflow",
    });
  });

  it("displays submitError and disables buttons while submitting", () => {
    const { getByTestId } = render(LocalIpcApprovalDialog, {
      props: {
        open: true,
        approval: SAMPLE_PROMPT,
        queueCount: 1,
        submitting: true,
        submitError: "IPC request expired",
      },
    });

    expect(getByTestId("local-ipc-approval-error").textContent).toContain(
      "IPC request expired",
    );
    expect(
      (getByTestId("local-ipc-approval-allow-btn") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (getByTestId("local-ipc-approval-deny-btn") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
