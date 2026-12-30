import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F17 — PR Ready for Review Sub-Workflows", () => {
  test("configures, saves, and removes pr_ready_for_review event branches on a PR node", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Ready for Review Flow");

    // github_mcp must NOT expose pr_ready_for_review event
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(
      app.workflows.addDialogEvent("pr_ready_for_review"),
    ).toHaveCount(0);
    await app.page.getByRole("button", { name: "Cancel" }).click();

    // create_pull_request MUST expose pr_ready_for_review event; attach Slack Notification branch
    await app.workflows.addStep("create_pull_request");
    await app.workflows.addBranchFromStep(1, {
      event: "pr_ready_for_review",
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
      app.workflows.blackboardBranch("steps.pr_ready_for_review_event"),
    ).toBeVisible();
    await app.workflows
      .blackboardBranch("steps.pr_ready_for_review_event")
      .click();
    await expect(
      app.workflows.blackboardLeaf(
        "steps.pr_ready_for_review_event.source_branch",
      ),
    ).toBeVisible();
    await expect(
      app.workflows.blackboardLeaf(
        "steps.pr_ready_for_review_event.target_branch",
      ),
    ).toBeVisible();
    await app.workflows
      .blackboardLeaf("steps.pr_ready_for_review_event.pr_title")
      .click();
    await app.workflows.blackboardAddButton.click();
    await expect(
      app.workflows.drawer.getByLabel("Message Template"),
    ).toHaveValue(/\{steps\.pr_ready_for_review_event\.pr_title\}$/);
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer.getByLabel("Channel ID").fill("C-REVIEWERS");
    await app.workflows.drawer
      .getByLabel("Message Template")
      .fill(
        "PR {steps.pr_ready_for_review_event.pr_title} ready ({steps.pr_ready_for_review_event.source_branch} -> {steps.pr_ready_for_review_event.target_branch})",
      );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    const readyEdges = edges.filter((e) => e.event === "pr_ready_for_review");
    expect(readyEdges).toHaveLength(1);
    expect(stepNodes[2]).toMatchObject({
      node_type: "slack_notification",
      slack_notification: {
        channel_id: "C-REVIEWERS",
        message_template:
          "PR {steps.pr_ready_for_review_event.pr_title} ready ({steps.pr_ready_for_review_event.source_branch} -> {steps.pr_ready_for_review_event.target_branch})",
      },
    });

    // Remove the branch node and verify update clears pr_ready_for_review edges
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
      updateCalls[0].args.edges.filter(
        (e) => e.event === "pr_ready_for_review",
      ),
    ).toEqual([]);
  });

  test("displays ready-for-review sub-workflow runs and step logs under the PR step", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1);
    const prStepKey =
      baseSteps.find((s) => s.step_type === "create_pull_request")?.step_key ??
      "workflow_step_2";

    const readySteps = [
      {
        step_key: "ready_for_review_1_step_0",
        step_type: "pr_ready_for_review",
        title: "PR Ready for Review · #365",
        status: "completed",
        subtitle: "Add ready for review event",
        logs: "Pull request: #365 - Add ready for review event\nTarget branch: main\n",
        started_at: "2026-12-30T12:00:00Z",
        completed_at: "2026-12-30T12:00:00Z",
        config_json: JSON.stringify({
          parent_step_key: prStepKey,
          ready_for_review_run_id: 1,
          pr_url: "https://github.com/acme/klingkrunk/pull/365",
          pr_number: 365,
          pr_title: "Add ready for review event",
          base_branch: "main",
          head_branch: "feat/gh-365",
          ready_at: "2026-12-30T12:00:00Z",
        }),
      },
      {
        step_key: "ready_for_review_1_step_1",
        step_type: "slack_notification",
        title: "Notify Reviewers",
        status: "completed",
        subtitle: "AcmeWS · C-REVIEWERS",
        logs: "Sent to C-REVIEWERS (AcmeWS)\n",
        started_at: "2026-12-30T12:00:01Z",
        completed_at: "2026-12-30T12:00:02Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...baseSteps, ...readySteps],
        },
      }),
    );

    await expect(app.timeline.edgeLabels).toHaveCount(0);

    await app.timeline.hoverStepByKey("ready_for_review_1_step_0");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Ready for review" }),
    ).toHaveCount(1);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Ready for review" }),
    ).toBeVisible();

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(
      app.timeline.stepByKey("ready_for_review_1_step_0"),
    ).toContainText("PR Ready for Review · #365");

    await app.timeline.stepByKey("ready_for_review_1_step_1").click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Sent to C-REVIEWERS (AcmeWS)",
    );
  });
});
