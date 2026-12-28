import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F15 — PR GitHub Action Failure Sub-Workflows", () => {
  test("configures watched workflows, auto-retry, blackboard context, saves, and removes an action failure sub-workflow on a PR step", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Action Failure Flow");

    // github_mcp must NOT expose attach:action_failure_sub_workflow
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(
      app.workflows.addDialogOption("attach:action_failure_sub_workflow"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose attach:action_failure_sub_workflow
    await app.workflows.addStep("create_pull_request");
    await app.workflows.attachToStep(1, "attach:action_failure_sub_workflow");
    await expect(app.workflows.actionFailureTriggerNodes).toHaveCount(1);

    // Watched GitHub workflows from .github/workflows show as checkboxes and auto-retry defaults to false
    const ciCheckbox = app.workflows.drawer.getByRole("checkbox", {
      name: /CI/i,
    });
    const lintCheckbox = app.workflows.drawer.getByRole("checkbox", {
      name: /Lint & Typecheck/i,
    });
    await expect(ciCheckbox).not.toBeChecked();
    await expect(lintCheckbox).not.toBeChecked();

    const autoRetryToggle = app.workflows.drawer.getByTestId(
      "action-failure-auto-retry-toggle",
    );
    await expect(autoRetryToggle).toHaveAttribute("aria-checked", "false");

    // Select CI workflow and enable auto-retry
    await ciCheckbox.check();
    await expect(ciCheckbox).toBeChecked();
    await autoRetryToggle.click();
    await expect(autoRetryToggle).toHaveAttribute("aria-checked", "true");

    // Nested create_pull_request and issue_update are disallowed in action failure sub-workflow dialog
    await app.workflows.openAddActionFailureDialog();
    await expect(app.workflows.addDialogOption("step:ai_agent")).toHaveCount(1);
    await expect(app.workflows.addDialogOption("step:commit_push")).toHaveCount(
      1,
    );
    await expect(
      app.workflows.addDialogOption("step:create_pull_request"),
    ).toHaveCount(0);
    await expect(
      app.workflows.addDialogOption("step:issue_update"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // Add AI Agent step and verify pr_action_failure_event blackboard fields
    await app.workflows.addActionFailureStep("ai_agent");
    await expect(app.workflows.actionFailureStepNodes).toHaveCount(1);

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
    await app.workflows.addActionFailureStep("commit_push");
    await expect(app.workflows.actionFailureStepNodes).toHaveCount(2);

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const prStep = nodes.find((n) => n.node_key === "step_2");
    expect(prStep?.node_type).toBe("create_pull_request");
    const afEdge1 = edges.find(
      (e) => e.source_node_key === "step_2" && e.event === "pr_action_failed",
    );
    const afEdge2 = edges.find(
      (e) =>
        e.source_node_key === afEdge1?.target_node_key &&
        e.event === "completed",
    );
    expect(
      nodes.find((n) => n.node_key === afEdge1?.target_node_key),
    ).toMatchObject({
      node_type: "ai_agent",
      config: expect.objectContaining({
        prompt:
          "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}) at {steps.pr_action_failure_event.step}:\n{steps.pr_action_failure_event.logs}",
      }),
    });
    expect(
      nodes.find((n) => n.node_key === afEdge2?.target_node_key),
    ).toMatchObject({
      node_type: "commit_push",
    });

    // Remove the sub-workflow via the trigger config drawer and verify save clears it
    await app.workflows.openActionFailureTriggerConfig(0);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove Sub-Workflow" })
      .click();
    await expect(app.workflows.actionFailureTriggerNodes).toHaveCount(0);
    await expect(app.workflows.actionFailureStepNodes).toHaveCount(0);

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

    await expect(
      app.page.getByTestId("action-failure-sub-workflow-branch"),
    ).toHaveCount(1);
    await expect(
      app.page.getByTestId("timeline-action-failure-entry-step"),
    ).toContainText("CI");

    await app.page
      .locator(
        '[data-testid="timeline-sub-workflow-step"][data-step-key="action_failure_1_step_1"]',
      )
      .click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Fixed failing assertion in test suite.",
    );
  });
});
