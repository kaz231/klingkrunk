import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F13 — PR Merge Conflict Sub-Workflows", () => {
  test("configures, saves, and removes a conflict sub-workflow on a PR step", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Conflict Flow");

    // github_mcp must NOT expose attach:conflict_sub_workflow
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(
      app.workflows.addDialogOption("attach:conflict_sub_workflow"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose attach:conflict_sub_workflow
    await app.workflows.addStep("create_pull_request");
    await app.workflows.attachToStep(1, "attach:conflict_sub_workflow");
    await expect(app.workflows.conflictTriggerNodes).toHaveCount(1);

    // Nested create_pull_request is disallowed inside the conflict sub-workflow
    await app.workflows.openAddConflictDialog();
    await expect(
      app.workflows.addDialogOption("step:create_pull_request"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // Add AI agent step and verify sub-workflow blackboard includes workflow, task, parent step, and conflict event
    await app.workflows.addConflictStep("ai_agent");
    await expect(app.workflows.conflictStepNodes).toHaveCount(1);
    await app.workflows.openAddContext();
    await expect(app.workflows.blackboardBranch("workflow")).toBeVisible();
    await expect(app.workflows.blackboardBranch("task")).toBeVisible();
    await expect(
      app.workflows.blackboardBranch("steps.create_pull_request_1"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardBranch("steps.pr_conflict_event"),
    ).toBeVisible();
    await app.workflows.blackboardBranch("steps.pr_conflict_event").click();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_conflict_event.target_branch"),
    ).toBeVisible();
    await app.workflows
      .blackboardLeaf("steps.pr_conflict_event.status")
      .click();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.drawer.getByLabel("Prompt")).toHaveValue(
      "{steps.pr_conflict_event.status}",
    );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill(
        "Resolve conflicts with {steps.pr_conflict_event.target_branch}.\n{steps.pr_conflict_event.status}",
      );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const conflictEdge = edges.find(
      (e) => e.source_node_key === "step_2" && e.event === "pr_conflict",
    );
    expect(conflictEdge).toBeDefined();
    expect(
      nodes.find((n) => n.node_key === conflictEdge.target_node_key),
    ).toMatchObject({
      node_type: "ai_agent",
      config: expect.objectContaining({
        prompt:
          "Resolve conflicts with {steps.pr_conflict_event.target_branch}.\n{steps.pr_conflict_event.status}",
      }),
    });

    // Remove the conflict sub-workflow and verify update clears it
    await app.workflows.openConflictTriggerConfig(0);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove Sub-Workflow" })
      .click();
    await expect(app.workflows.conflictTriggerNodes).toHaveCount(0);
    await expect(app.workflows.conflictStepNodes).toHaveCount(0);

    await app.workflows.saveChanges();
    await expect(app.workflows.savedBanner).toBeVisible();

    const updateCalls = await app.getCalls("update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    expect(
      updateCalls[0].args.edges.filter((e) => e.event === "pr_conflict"),
    ).toEqual([]);
  });

  test("displays conflict sub-workflow runs, step logs, and mergeability check status under the PR step", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1);
    const prStepKey =
      baseSteps.find((s) => s.step_type === "create_pull_request")?.step_key ??
      "workflow_step_2";

    const conflictSteps = [
      {
        step_key: "conflict_1_step_0",
        step_type: "pr_conflict",
        title: "Merge Conflict · abc1234",
        status: "completed",
        subtitle: "Merge conflicts detected on abc1234 against main",
        logs: "Detected merge conflict on PR #88 (head abc1234 -> main)\n",
        started_at: "2026-12-01T10:10:00Z",
        completed_at: "2026-12-01T10:10:00Z",
        config_json: JSON.stringify({
          parent_step_key: prStepKey,
          conflict_run_id: 1,
          head_sha: "abc1234567890",
          base_branch: "main",
          head_branch: "feat/SF-101-fix-auth-redirect",
          pr_url: "https://github.com/acme/klingkrunk/pull/88",
          pr_number: 88,
          pr_title: "Fix auth redirect",
          detected_at: "2026-12-01T10:10:00Z",
        }),
      },
      {
        step_key: "conflict_1_step_1",
        step_type: "ai_agent",
        title: "Resolve Conflicts",
        status: "completed",
        subtitle: "Resolved auth.js conflicts",
        logs: "Merged origin/main and resolved conflict markers in src/auth.js\n",
        started_at: "2026-12-01T10:10:01Z",
        completed_at: "2026-12-01T10:10:45Z",
      },
      {
        step_key: "conflict_1_step_2",
        step_type: "mergeability_check",
        title: "Check Mergeability",
        status: "completed",
        subtitle: "No conflicts remain against main",
        logs: "git merge-tree --write-tree HEAD origin/main succeeded (0 conflicts)\n",
        started_at: "2026-12-01T10:10:46Z",
        completed_at: "2026-12-01T10:10:48Z",
      },
      {
        step_key: "conflict_2_step_0",
        step_type: "pr_conflict",
        title: "Merge Conflict · fff9999",
        status: "completed",
        subtitle: "Merge conflicts detected on fff9999 against main",
        logs: "Detected merge conflict on PR #88 (head fff9999 -> main)\n",
        started_at: "2026-12-01T10:20:00Z",
        completed_at: "2026-12-01T10:20:00Z",
        config_json: JSON.stringify({
          parent_step_key: prStepKey,
          conflict_run_id: 2,
          head_sha: "fff99990000",
          base_branch: "main",
          head_branch: "feat/SF-101-fix-auth-redirect",
          pr_url: "https://github.com/acme/klingkrunk/pull/88",
          pr_number: 88,
          pr_title: "Fix auth redirect",
          detected_at: "2026-12-01T10:20:00Z",
        }),
      },
      {
        step_key: "conflict_2_step_1",
        step_type: "mergeability_check",
        title: "Check Mergeability",
        status: "failed",
        subtitle: "Merge conflicts still present against main",
        logs: "git merge-tree --write-tree HEAD origin/main found remaining conflicts\n",
        started_at: "2026-12-01T10:20:02Z",
        completed_at: "2026-12-01T10:20:04Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: { 1: [...baseSteps, ...conflictSteps] },
      }),
    );

    const branches = app.page.getByTestId("conflict-sub-workflow-branch");
    await expect(branches).toHaveCount(2);
    await expect(branches.nth(0)).toContainText("PR #88");
    await expect(branches.nth(0)).toContainText("abc1234");
    await expect(branches.nth(0)).toContainText("Target: main");
    await expect(branches.nth(0)).toContainText("Completed");
    await expect(branches.nth(1)).toContainText("Failed");

    const checkSuccess = app.page.locator(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_1_step_2"]',
    );
    await expect(checkSuccess).toHaveAttribute(
      "data-step-type",
      "mergeability_check",
    );
    await expect(checkSuccess).toHaveAttribute("data-step-status", "completed");
    await expect(checkSuccess).toContainText("Check Mergeability");

    const checkFailed = app.page.locator(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_2_step_1"]',
    );
    await expect(checkFailed).toHaveAttribute("data-step-status", "failed");

    // Inspect logs of conflict agent step and mergeability check step
    await app.page
      .locator(
        '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_1_step_1"]',
      )
      .click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "resolved conflict markers in src/auth.js",
    );

    await checkSuccess.click();
    await expect(app.drawer.logs.output).toContainText(
      "git merge-tree --write-tree HEAD origin/main succeeded",
    );
  });
});
