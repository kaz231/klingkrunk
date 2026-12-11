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
});
