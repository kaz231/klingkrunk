import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F14 — PR Merged Sub-Workflows", () => {
  test("configures, reorders, saves, and removes a merged sub-workflow on a PR step", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Merged Flow");

    // github_mcp must NOT expose attach:merged_sub_workflow
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(
      app.workflows.addDialogOption("attach:merged_sub_workflow"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose attach:merged_sub_workflow
    await app.workflows.addStep("create_pull_request");
    await app.workflows.attachToStep(1, "attach:merged_sub_workflow");
    await expect(app.workflows.mergedTriggerNodes).toHaveCount(1);

    // Merged sub-workflow dialog limits steps to issue_update, slack_notification, script, ai_agent
    await app.workflows.openAddMergedDialog();
    await expect(
      app.workflows.addDialogOption("step:issue_update"),
    ).toHaveCount(1);
    await expect(
      app.workflows.addDialogOption("step:slack_notification"),
    ).toHaveCount(1);
    await expect(app.workflows.addDialogOption("step:script")).toHaveCount(1);
    await expect(app.workflows.addDialogOption("step:ai_agent")).toHaveCount(1);
    await expect(
      app.workflows.addDialogOption("step:create_pull_request"),
    ).toHaveCount(0);
    await expect(app.workflows.addDialogOption("step:commit_push")).toHaveCount(
      0,
    );
    await expect(app.workflows.addDialogOption("step:github_mcp")).toHaveCount(
      0,
    );
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // Add Slack Notification step and verify sub-workflow blackboard includes workflow, task, parent step, and merged event
    await app.workflows.addMergedStep("slack_notification");
    await expect(app.workflows.mergedStepNodes).toHaveCount(1);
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

    // Add Script step and reorder it above Slack Notification
    await app.workflows.addMergedStep("script");
    await expect(app.workflows.mergedStepNodes).toHaveCount(2);
    await app.workflows.drawer
      .getByLabel("Command")
      .fill("echo merged {pr_title}");
    await app.workflows.drawer
      .getByRole("button", { name: "Move step up" })
      .click();

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const mergedEdge1 = edges.find(
      (e) => e.source_node_key === "step_2" && e.event === "merged",
    );
    const mergedEdge2 = edges.find(
      (e) =>
        e.source_node_key === mergedEdge1?.target_node_key &&
        e.event === "completed",
    );
    expect(
      nodes.find((n) => n.node_key === mergedEdge1?.target_node_key),
    ).toMatchObject({
      node_type: "script",
      command: "echo merged {pr_title}",
    });
    expect(
      nodes.find((n) => n.node_key === mergedEdge2?.target_node_key),
    ).toMatchObject({
      node_type: "slack_notification",
      slack_notification: {
        channel_id: "C-RELEASES",
        message_template:
          "PR {steps.pr_merged_event.pr_title} merged ({steps.pr_merged_event.source_branch} -> {steps.pr_merged_event.target_branch})",
      },
    });

    // Remove a single merged sub-workflow step
    await app.workflows.openMergedStepConfig(0);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove step" })
      .click();
    await expect(app.workflows.mergedStepNodes).toHaveCount(1);

    // Remove the merged sub-workflow and verify update clears it
    await app.workflows.openMergedTriggerConfig(0);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove Sub-Workflow" })
      .click();
    await expect(app.workflows.mergedTriggerNodes).toHaveCount(0);
    await expect(app.workflows.mergedStepNodes).toHaveCount(0);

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

    await expect(
      app.page.getByTestId("merged-sub-workflow-branch"),
    ).toHaveCount(1);
    await expect(
      app.page.getByTestId("timeline-merged-entry-step"),
    ).toContainText("PR Merged · #149");

    await app.page
      .locator(
        '[data-testid="timeline-sub-workflow-step"][data-step-key="merged_1_step_1"]',
      )
      .click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Sent to C-RELEASES (AcmeWS)",
    );
  });
});
