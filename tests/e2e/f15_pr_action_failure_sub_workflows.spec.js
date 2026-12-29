import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F15 — PR GitHub Action Failure Sub-Workflows", () => {
  test("configures pr_action_failed event branch, blackboard context, saves, and removes it on a PR node", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Action Failure Flow");

    // github_mcp must NOT expose pr_action_failed event
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(app.workflows.addDialogEvent("pr_action_failed")).toHaveCount(
      0,
    );
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose pr_action_failed event
    await app.workflows.addStep("create_pull_request");
    await app.workflows.addBranchFromStep(1, {
      event: "pr_action_failed",
      stepType: "ai_agent",
      mode: "parallel",
    });
    await expect(app.workflows.stepNodes).toHaveCount(3);

    await app.workflows.openAddContext();
    await expect(
      app.workflows.blackboardBranch("steps.pr_action_failure_event"),
    ).toBeVisible();
    await app.workflows
      .blackboardBranch("steps.pr_action_failure_event")
      .click();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_action_failure_event.workflow"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_action_failure_event.status"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_action_failure_event.step"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_action_failure_event.logs"),
    ).toBeVisible();
    await app.workflows
      .blackboardLeaf("steps.pr_action_failure_event.logs")
      .click();
    await app.workflows.blackboardAddButton.click();

    await expect(app.workflows.drawer.getByLabel("Prompt")).toHaveValue(
      /\{steps\.pr_action_failure_event\.logs\}$/,
    );
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill(
        "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}) at {steps.pr_action_failure_event.step}:\n{steps.pr_action_failure_event.logs}",
      );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);

    // Add a Commit & Push step after the AI step
    await app.workflows.addBranchFromStep(2, {
      event: "completed",
      stepType: "commit_push",
      mode: "insert",
    });
    await expect(app.workflows.stepNodes).toHaveCount(4);

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes[2]).toMatchObject({
      node_type: "ai_agent",
      config: expect.objectContaining({
        prompt:
          "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}) at {steps.pr_action_failure_event.step}:\n{steps.pr_action_failure_event.logs}",
      }),
    });
    expect(stepNodes[3]).toMatchObject({
      node_type: "commit_push",
    });
    expect(edges).toContainEqual({
      source_node_key: stepNodes[1].node_key,
      event: "pr_action_failed",
      target_node_key: stepNodes[2].node_key,
    });

    // Remove the recovery branch nodes and verify update clears pr_action_failed edges
    await app.workflows.openStepConfig(3);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove step" })
      .click();
    await app.workflows.openStepConfig(2);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove step" })
      .click();
    await expect(app.workflows.stepNodes).toHaveCount(2);

    await app.workflows.saveChanges();
    await expect(app.workflows.savedBanner).toBeVisible();

    const updateCalls = await app.getCalls("update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    expect(
      updateCalls[0].args.edges.filter((e) => e.event === "pr_action_failed"),
    ).toEqual([]);
  });

  test("displays action failure sub-workflow runs and step logs under the PR step", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1);
    const prStepKey =
      baseSteps.find((s) => s.step_type === "create_pull_request")?.step_key ??
      "workflow_step_2";

    const actionFailureSteps = [
      {
        step_key: "action_failure_1_step_0",
        step_type: "pr_action_failure",
        title: "CI · failed",
        status: "completed",
        subtitle: "Run tests",
        logs: "Workflow: CI\nStatus: failed\nFailed step: Run tests\n\nAssertionError: expected 1 to equal 2",
        started_at: "2026-12-15T12:00:00Z",
        completed_at: "2026-12-15T12:00:00Z",
        config_json: JSON.stringify({
          parent_step_key: prStepKey,
          action_failure_run_id: 1,
          github_run_id: 9012,
          run_attempt: 1,
          workflow: "CI",
          workflow_path: ".github/workflows/ci.yml",
          status: "failed",
          step: "Run tests",
          logs: "AssertionError: expected 1 to equal 2",
          completed_at: "2026-12-15T12:00:00Z",
        }),
      },
      {
        step_key: "action_failure_1_step_1",
        step_type: "ai_agent",
        title: "Fix CI Failure",
        status: "completed",
        subtitle: "claude",
        logs: "Fixed failing assertion in test suite.\n",
        started_at: "2026-12-15T12:00:01Z",
        completed_at: "2026-12-15T12:00:30Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...baseSteps, ...actionFailureSteps],
        },
      }),
    );

    await expect(app.timeline.edgeLabels).toHaveCount(0);

    await app.timeline.hoverStepByKey("action_failure_1_step_0");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Action failed" }),
    ).toHaveCount(1);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Action failed" }),
    ).toBeVisible();

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(
      app.timeline.stepByKey("action_failure_1_step_0"),
    ).toContainText("CI");

    await app.timeline.stepByKey("action_failure_1_step_1").click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Fixed failing assertion in test suite.",
    );
  });
});
