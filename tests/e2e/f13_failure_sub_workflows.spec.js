import {
  createPopulatedSeed,
  createProject,
  createProjectTechnologies,
  createTaskSteps,
  createTelemetry,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F13 — Script Failure Branches & Retry Limit", () => {
  test("wires failed event branches on script, js_script, and makefile nodes, validates retry limits, and saves", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      github_connector_id: "gh-1",
      slack_connector_id: "slack-1",
    });
    const seed = createPopulatedSeed({
      projects: [project],
      techInfoByPath: {
        [project.path]: createProjectTechnologies({
          go: {
            detected: true,
            makefiles: [
              {
                cwd: ".",
                filename: "Makefile",
                targets: ["test", "lint"],
              },
            ],
          },
        }),
      },
    });
    await app.boot(seed);

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    // Wait for project tech context (js_script + makefile) to hydrate
    await app.workflows.openAddStartDialog();
    await expect(app.workflows.addDialogOption("step:js_script")).toBeVisible();
    await expect(app.workflows.addDialogOption("step:makefile")).toBeVisible();
    await app.workflows.cancelAddButton.click();

    await app.workflows.nameInput.fill("Self-Healing CI");

    // 1) Add script, js_script, and makefile nodes and validate retry limit
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel("Command").fill("cargo test");
    const retryInput = app.workflows.drawer.getByTestId(
      "script-retry-limit-input",
    );
    await expect(retryInput).toHaveValue("3");

    // Reject negative retry limit
    await retryInput.fill("-1");
    await expect(
      app.workflows.drawer.getByTestId("script-retry-limit-error"),
    ).toHaveText("Retry limit cannot be negative.");
    await expect(app.workflows.createWorkflowButton).toBeDisabled();

    // Reject non-integer retry limit
    await retryInput.fill("1.5");
    await expect(
      app.workflows.drawer.getByTestId("script-retry-limit-error"),
    ).toHaveText("Retry limit must be a non-negative whole number.");
    await expect(app.workflows.createWorkflowButton).toBeDisabled();

    // Set valid retry limit of 4
    await retryInput.fill("4");
    await expect(
      app.workflows.drawer.getByTestId("script-retry-limit-error"),
    ).toHaveCount(0);

    await app.workflows.addStep("js_script");
    await app.workflows.addStep("makefile");

    // Attach failed event branch to script node & verify failure_event blackboard fields
    await app.workflows.addBranchFromStep(0, {
      event: "failed",
      stepType: "ai_agent",
      mode: "parallel",
    });

    await expect(
      app.workflows.drawer.getByTestId("add-context-button"),
    ).toBeVisible();
    await app.workflows.openAddContext();
    await app.workflows.blackboardBranch("steps.failure_event").click();
    await app.workflows.blackboardLeaf("steps.failure_event.output").click();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.drawer.getByLabel("Prompt")).toHaveValue(
      "{steps.failure_event.output}",
    );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill("Fix the failure:\n{steps.failure_event.output}");

    // Attach failed branch to js_script node (default retry limit = 3)
    await app.workflows.addBranchFromStep(1, {
      event: "failed",
      stepType: "script",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel("Command").fill("pnpm lint --fix");

    // Attach failed branch to makefile node
    await app.workflows.addBranchFromStep(2, {
      event: "failed",
      stepType: "script",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel("Command").fill("make clean");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes[0]).toMatchObject({ node_type: "script", retry_limit: 4 });
    expect(stepNodes[1]).toMatchObject({
      node_type: "js_script",
      retry_limit: 3,
    });
    expect(stepNodes[2]).toMatchObject({
      node_type: "makefile",
      retry_limit: 3,
    });
    expect(stepNodes[3].config.prompt).toBe(
      "Fix the failure:\n{steps.failure_event.output}",
    );
    expect(edges.filter((e) => e.event === "failed")).toHaveLength(3);
  });

  test("displays failure sub-workflow branch, try count, and script failure output on the task timeline", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1, [
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Cargo test",
        status: "completed",
        subtitle: "cargo test",
        logs: "test_math FAILED\nRetry succeeded!",
        started_at: "2026-12-01T10:00:00Z",
        completed_at: "2026-12-01T10:02:00Z",
      },
      {
        step_key: "workflow_step_2",
        step_type: "commit_push",
        title: "Commit fix",
        status: "completed",
      },
    ]);

    const failureSteps = [
      {
        id: 501,
        task_id: 1,
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "completed",
        subtitle: null,
        logs: "",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 2,
          retry_limit: 3,
          script_output: "assertion `left == right` failed at test_math",
        }),
        started_at: "2026-12-01T10:00:15Z",
        completed_at: "2026-12-01T10:00:50Z",
        created_at: "2026-12-01T10:00:15Z",
      },
      {
        id: 502,
        task_id: 1,
        step_key: "failure_workflow_step_1_step_1",
        step_type: "ai_agent",
        title: "Fix failing test",
        status: "completed",
        subtitle: "claude (sonnet)",
        logs: "Fixed assertion in math module.",
        config_json: JSON.stringify({
          agent: "claude",
          prompt: "Fix error:\nassertion `left == right` failed at test_math",
        }),
        started_at: "2026-12-01T10:00:16Z",
        completed_at: "2026-12-01T10:00:48Z",
        created_at: "2026-12-01T10:00:16Z",
      },
    ];

    const seed = createPopulatedSeed({
      stepsByTask: { 1: [...baseSteps, ...failureSteps] },
      telemetryByTask: {
        1: [
          createTelemetry({ task_id: 1 }),
          {
            id: 51,
            task_id: 1,
            step_key: "failure_workflow_step_1_step_1",
            claude_session_id: "sess-fail-fix-1",
            cost_usd: 0.14,
            skills: [],
            mcp_used: false,
            base_commit: "abc123",
            diff_snapshot: "",
            updated_at: "2026-12-01T10:00:48Z",
            created_at: "2026-12-01T10:00:16Z",
          },
        ],
      },
    });

    await app.boot(seed);

    const entryStep = app.timeline.stepByKey("failure_workflow_step_1_step_0");
    const subStep = app.timeline.stepByKey("failure_workflow_step_1_step_1");
    await expect(entryStep).toBeVisible();
    await expect(subStep).toBeVisible();
    await expect(app.timeline.edgeLabels).toHaveCount(0);

    await app.timeline.hoverStepByKey("failure_workflow_step_1_step_0");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Failed" }),
    ).toHaveCount(1);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Failed" }),
    ).toBeVisible();

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);

    const parentBox = await app.timeline
      .stepByKey("workflow_step_1")
      .boundingBox();
    const entryBox = await entryStep.boundingBox();
    const subBox = await subStep.boundingBox();
    expect(parentBox).toBeTruthy();
    expect(entryBox).toBeTruthy();
    expect(subBox).toBeTruthy();
    expect(parentBox.x).toBeLessThan(entryBox.x);
    expect(entryBox.x).toBeLessThan(subBox.x);

    await entryStep.click();
    const meta = app.timeline.sideDrawer.getByTestId(
      "failure-sub-workflow-drawer-meta",
    );
    await expect(meta).toBeVisible();
    await expect(meta).toContainText("2 / 3");
    await expect(meta).toContainText(
      "assertion `left == right` failed at test_math",
    );
  });
});
