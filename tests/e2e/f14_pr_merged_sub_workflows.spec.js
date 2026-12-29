import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F14 — PR Merged Sub-Workflows", () => {
  test("configures, saves, and removes merged event branches on a PR node", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Merged Flow");

    // github_mcp must NOT expose merged event
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(app.workflows.addDialogEvent("merged")).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose merged event; attach Slack Notification branch
    await app.workflows.addStep("create_pull_request");
    await app.workflows.addBranchFromStep(1, {
      event: "merged",
      stepType: "slack_notification",
      mode: "parallel",
    });
    await expect(app.workflows.stepNodes).toHaveCount(3);
    await app.workflows.openAddContext();
    await expect(app.workflows.blackboardBranch("workflow")).toBeVisible();
    await expect(app.workflows.blackboardBranch("task")).toBeVisible();
    await expect(
      app.workflows.blackboardBranch("steps.create_pull_request_1"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardBranch("steps.pr_merged_event"),
    ).toBeVisible();
    await app.workflows.blackboardBranch("steps.pr_merged_event").click();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_merged_event.source_branch"),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardLeaf("steps.pr_merged_event.target_branch"),
    ).toBeVisible();
    await app.workflows
      .blackboardLeaf("steps.pr_merged_event.pr_title")
      .click();
    await app.workflows.blackboardAddButton.click();
    await expect(
      app.workflows.drawer.getByLabel("Message Template"),
    ).toHaveValue(/\{steps\.pr_merged_event\.pr_title\}$/);
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer.getByLabel("Channel ID").fill("C-RELEASES");
    await app.workflows.drawer
      .getByLabel("Message Template")
      .fill(
        "PR {steps.pr_merged_event.pr_title} merged ({steps.pr_merged_event.source_branch} -> {steps.pr_merged_event.target_branch})",
      );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);

    // Attach a second parallel Script branch on the same merged event
    await app.workflows.addBranchFromStep(1, {
      event: "merged",
      stepType: "script",
      mode: "parallel",
    });
    await expect(app.workflows.stepNodes).toHaveCount(4);
    await app.workflows.drawer
      .getByLabel("Command")
      .fill("echo merged {steps.pr_merged_event.pr_title}");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    const mergedEdges = edges.filter((e) => e.event === "merged");
    expect(mergedEdges).toHaveLength(2);
    expect(stepNodes[2]).toMatchObject({
      node_type: "slack_notification",
      slack_notification: {
        channel_id: "C-RELEASES",
        message_template:
          "PR {steps.pr_merged_event.pr_title} merged ({steps.pr_merged_event.source_branch} -> {steps.pr_merged_event.target_branch})",
      },
    });
    expect(stepNodes[3]).toMatchObject({
      node_type: "script",
      command: "echo merged {steps.pr_merged_event.pr_title}",
    });

    // Remove both merged branch nodes and verify update clears merged edges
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
      updateCalls[0].args.edges.filter((e) => e.event === "merged"),
    ).toEqual([]);
  });

  test("displays merged sub-workflow runs and step logs under the PR step", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1);
    const prStepKey =
      baseSteps.find((s) => s.step_type === "create_pull_request")?.step_key ??
      "workflow_step_2";

    const mergedSteps = [
      {
        step_key: "merged_1_step_0",
        step_type: "pr_merged",
        title: "PR Merged · #149",
        status: "completed",
        subtitle: "Add merged sub-workflow",
        logs: "Pull request: #149 - Add merged sub-workflow\nTarget branch: main\n",
        started_at: "2026-12-13T12:00:00Z",
        completed_at: "2026-12-13T12:00:00Z",
        config_json: JSON.stringify({
          parent_step_key: prStepKey,
          merged_run_id: 1,
          pr_url: "https://github.com/acme/klingkrunk/pull/149",
          pr_number: 149,
          pr_title: "Add merged sub-workflow",
          base_branch: "main",
          head_branch: "feat/gh-149",
          merged_at: "2026-12-13T12:00:00Z",
        }),
      },
      {
        step_key: "merged_1_step_1",
        step_type: "slack_notification",
        title: "Notify Release",
        status: "completed",
        subtitle: "AcmeWS · C-RELEASES",
        logs: "Sent to C-RELEASES (AcmeWS)\n",
        started_at: "2026-12-13T12:00:01Z",
        completed_at: "2026-12-13T12:00:02Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...baseSteps, ...mergedSteps],
        },
      }),
    );

    await expect(app.timeline.edgeLabels).toHaveCount(0);

    await app.timeline.hoverStepByKey("merged_1_step_0");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Merged" }),
    ).toHaveCount(1);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Merged" }),
    ).toBeVisible();

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(app.timeline.stepByKey("merged_1_step_0")).toContainText(
      "PR Merged · #149",
    );

    await app.timeline.stepByKey("merged_1_step_1").click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Sent to C-RELEASES (AcmeWS)",
    );
  });
});
