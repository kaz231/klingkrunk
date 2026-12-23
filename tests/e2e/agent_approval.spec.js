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

    // Trigger a third approval for codex and approve it
    const thirdApproval = {
      requestId: "req-e2e-3",
      runId: `${taskId}:workflow_step_1`,
      agent: "codex",
      toolName: "Agent Approval",
      target: "Implement ticket",
      preview: "Approve modifying Cargo.toml?",
      reason: "Paused at AGENTS.md stop condition",
    };

    await app.emitEvent("agent://approval-required", thirdApproval);
    await expect(notice).toBeVisible();
    await app.timeline.openApprovalDialog("Implement ticket");

    await expect(dialog.root).toBeVisible();
    await expect(dialog.agentBadge).toContainText("Codex");

    await dialog.approve();
    await expect(dialog.root).not.toBeVisible();
    await expect(notice).not.toBeVisible();

    const finalCalls = await app.getCalls("resolve_approval");
    expect(finalCalls).toHaveLength(3);
    expect(finalCalls[2].args).toEqual({
      requestId: "req-e2e-3",
      decision: "allow",
      feedback: null,
    });
  });

  test("handles JSON exit envelope approval request, approval continuation, and custom prompt", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    const taskId = seed.tasks[0].id;
    const steps = seed.stepsByTask[taskId];
    const aiStep = steps.find((s) => s.step_key === "workflow_step_1");
    aiStep.status = "in_progress";
    aiStep.completed_at = null;

    await app.boot(seed);

    const notice = app.timeline.stepApprovalNotice("Implement ticket");
    const dialog = app.agentApprovalDialog;

    await app.emitEvent("agent://approval-required", {
      requestId: "req-env-approve",
      runId: `${taskId}:workflow_step_1`,
      agent: "agy",
      toolName: "Agent Approval",
      target: "Implement ticket",
      preview: "Approve modifying src-tauri/src/db/schema.rs",
      reason: "Paused at AGENTS.md stop condition",
    });

    await expect(notice).toBeVisible();
    await app.timeline.openApprovalDialog("Implement ticket");
    await expect(dialog.root).toBeVisible();
    await expect(dialog.root).toContainText("Agent Approval Required");
    await expect(dialog.root).toContainText("Approval Request");
    await expect(dialog.preview).toContainText(
      "Approve modifying src-tauri/src/db/schema.rs",
    );

    await dialog.approve();
    await expect(dialog.root).not.toBeVisible();

    await app.emitEvent("agent://approval-required", {
      requestId: "req-env-custom",
      runId: `${taskId}:workflow_step_1`,
      agent: "claude",
      toolName: "Agent Approval",
      target: "Implement ticket",
      preview: "Approve adding a new dependency?",
      reason: "Paused before updating Cargo.toml",
    });

    await app.timeline.openApprovalDialog("Implement ticket");
    await expect(dialog.root).toBeVisible();
    await dialog.alternativePrompt.fill(
      "Use stdlib instead of adding a new dependency",
    );
    await expect(dialog.rejectButton).toContainText("Send Custom Prompt");
    await dialog.rejectButton.click();
    await expect(dialog.root).not.toBeVisible();

    const calls = await app.getCalls("resolve_approval");
    expect(calls).toHaveLength(2);
    expect(calls[0].args).toEqual({
      requestId: "req-env-approve",
      decision: "allow",
      feedback: null,
    });
    expect(calls[1].args).toEqual({
      requestId: "req-env-custom",
      decision: "deny",
      feedback: "Use stdlib instead of adding a new dependency",
    });
  });
});
