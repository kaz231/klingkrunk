import { createPopulatedSeed, expect, test } from "./helpers/fixtures.js";

test.describe("Agent PreToolUse Approval Flow", () => {
  test("shows step approval notice, opens dialog, approves and rejects with alternative instructions", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    const taskId = seed.tasks[0].id;
    const steps = seed.stepsByTask[taskId];
    const aiStep = steps.find((s) => s.step_key === "workflow_step_1");
    aiStep.status = "in_progress";
    aiStep.completed_at = null;

    await app.boot(seed);

    const stepCard = app.timeline.stepCard("Implement ticket");
    await expect(stepCard).toBeVisible();
    const notice = app.timeline.stepApprovalNotice("Implement ticket");
    await expect(notice).not.toBeVisible();

    const firstApproval = {
      requestId: "req-e2e-1",
      runId: `${taskId}:workflow_step_1`,
      agent: "claude",
      toolName: "Edit",
      target: "src-tauri/src/db/schema.rs",
      preview: "ALTER TABLE tasks ADD COLUMN approval_state TEXT;",
      reason: "Editing protected schema/migration path",
    };

    await app.emitEvent("agent://approval-required", firstApproval);

    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Approval required: Edit");
    await expect(notice).toContainText("src-tauri/src/db/schema.rs");

    await app.timeline.openApprovalDialog("Implement ticket");

    const dialog = app.agentApprovalDialog;
    await expect(dialog.root).toBeVisible();
    await expect(dialog.agentBadge).toContainText("Claude Code");
    await expect(dialog.toolBadge).toContainText("Edit");
    await expect(dialog.target).toContainText("src-tauri/src/db/schema.rs");
    await expect(dialog.preview).toContainText(
      "ALTER TABLE tasks ADD COLUMN approval_state TEXT;",
    );

    await dialog.approve();
    await expect(dialog.root).not.toBeVisible();
    await expect(notice).not.toBeVisible();

    const approveCalls = await app.getCalls("resolve_approval");
    expect(approveCalls).toHaveLength(1);
    expect(approveCalls[0].args).toEqual({
      requestId: "req-e2e-1",
      decision: "allow",
      feedback: null,
    });

    // Trigger a second approval for agy and reject with alternative instructions
    const secondApproval = {
      requestId: "req-e2e-2",
      runId: `${taskId}:workflow_step_1`,
      agent: "agy",
      toolName: "run_command",
      target: "psql -c 'DROP TABLE legacy_audit;'",
      preview: "psql -c 'DROP TABLE legacy_audit;'",
      reason: "Shell command matched destructive SQL/migration guardrail",
    };

    await app.emitEvent("agent://approval-required", secondApproval);
    await expect(notice).toBeVisible();
    await app.timeline.openApprovalDialog("Implement ticket");

    await expect(dialog.root).toBeVisible();
    await expect(dialog.agentBadge).toContainText("Antigravity (agy)");

    await dialog.reject("Rename the table instead of dropping it");

    await expect(dialog.root).not.toBeVisible();
    await expect(notice).not.toBeVisible();

    const allCalls = await app.getCalls("resolve_approval");
    expect(allCalls).toHaveLength(2);
    expect(allCalls[1].args).toEqual({
      requestId: "req-e2e-2",
      decision: "deny",
      feedback: "Rename the table instead of dropping it",
    });
  });

  test("renders approval CTA for Stop hard-stop, supports approve and plain deny blocking completion", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    const taskId = seed.tasks[0].id;
    const steps = seed.stepsByTask[taskId];
    const aiStep = steps.find((s) => s.step_key === "workflow_step_1");
    aiStep.status = "in_progress";
    aiStep.completed_at = null;

    await app.boot(seed);

    const stepCard = app.timeline.stepCard("Implement ticket");
    await expect(stepCard).toBeVisible();
    await expect(stepCard).toContainText("In progress");

    const notice = app.timeline.stepApprovalNotice("Implement ticket");
    await expect(notice).not.toBeVisible();

    const stopApproval = {
      requestId: "req-stop-e2e-1",
      runId: `${taskId}:workflow_step_1`,
      agent: "claude",
      toolName: "Stop",
      target: "Agent stopped for approval",
      preview:
        "Hard stop: AGENTS.md prohibits modifying src-tauri/src/db/schema.rs without explicit approval.",
      reason: "Coding agent stopped and requested approval",
    };

    await app.emitEvent("agent://approval-required", stopApproval);

    await expect(stepCard).toContainText("In progress");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Approval required: Stop");
    await expect(notice).toContainText("Agent stopped for approval");

    await app.timeline.openApprovalDialog("Implement ticket");
    const dialog = app.agentApprovalDialog;
    await expect(dialog.root).toBeVisible();
    await expect(dialog.agentBadge).toContainText("Claude Code");
    await expect(dialog.toolBadge).toContainText("Stop");
    await expect(dialog.target).toContainText("Agent stopped for approval");
    await expect(dialog.preview).toContainText(
      "Hard stop: AGENTS.md prohibits modifying src-tauri/src/db/schema.rs",
    );

    // Approve resumes agent
    await dialog.approve();
    await expect(dialog.root).not.toBeVisible();
    await expect(notice).not.toBeVisible();

    // Second hard-stop denied without instructions blocks step completion
    const secondStopApproval = {
      requestId: "req-stop-e2e-2",
      runId: `${taskId}:workflow_step_1`,
      agent: "agy",
      toolName: "Stop",
      target: "Agent stopped for approval",
      preview:
        "Stop condition triggered for src-tauri/capabilities/default.json.",
      reason: "Coding agent stopped and requested approval",
    };

    await app.emitEvent("agent://approval-required", secondStopApproval);
    await expect(notice).toBeVisible();
    await app.timeline.openApprovalDialog("Implement ticket");
    await expect(dialog.root).toBeVisible();

    await dialog.reject();
    await expect(dialog.root).not.toBeVisible();
    await expect(notice).not.toBeVisible();

    const resolveCalls = await app.getCalls("resolve_approval");
    expect(resolveCalls).toHaveLength(2);
    expect(resolveCalls[0].args).toEqual({
      requestId: "req-stop-e2e-1",
      decision: "allow",
      feedback: null,
    });
    expect(resolveCalls[1].args).toEqual({
      requestId: "req-stop-e2e-2",
      decision: "deny",
      feedback: null,
    });

    await app.emitEvent("task-step-updated", {
      task_id: taskId,
      step: {
        ...aiStep,
        status: "failed",
        completed_at: "2026-03-10T10:05:00Z",
      },
    });
    await expect(stepCard).toContainText("Failed");
  });
});
