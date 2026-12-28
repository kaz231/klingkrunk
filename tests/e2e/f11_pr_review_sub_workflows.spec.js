import {
  createPopulatedSeed,
  createTaskSteps,
  createTelemetry,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F11 — PR Review Sub-Workflows", () => {
  test("defines and saves a review sub-workflow on create_pull_request steps while excluding github_mcp steps", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Review Automation");
    await app.workflows.addStep("github_mcp");
    await app.workflows.openAddStepDialog(0);
    await expect(
      app.workflows.addDialogOption("attach:review_sub_workflow"),
    ).toHaveCount(0);
    await app.workflows.cancelAddButton.click();

    await app.workflows.addStep("create_pull_request");
    await app.workflows.attachToStep(1, "attach:review_sub_workflow");
    await expect(app.workflows.reviewTriggerNodes).toHaveCount(1);

    await app.workflows.addSubWorkflowStep("script");
    await expect(app.workflows.reviewStepNodes).toHaveCount(1);
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    expect(nodes.find((n) => n.node_key === "step_1")?.node_type).toBe(
      "github_mcp",
    );
    expect(nodes.find((n) => n.node_key === "step_2")?.node_type).toBe(
      "create_pull_request",
    );
    const reviewEdge = edges.find(
      (e) =>
        e.source_node_key === "step_2" && e.event === "code_review_assigned",
    );
    expect(reviewEdge).toBeDefined();
    const reviewNode = nodes.find(
      (n) => n.node_key === reviewEdge.target_node_key,
    );
    expect(reviewNode?.command).toBe("pnpm test");
  });

  test("adds Update PR Description after Commit & Push in a PR review sub-workflow and excludes it from main workflow", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Description Sync");

    // Main pipeline must NOT offer Update PR Description
    await app.workflows.openAddMainDialog();
    await expect(
      app.workflows.addDialogOption("step:update_pr_description"),
    ).toHaveCount(0);
    await app.workflows.cancelAddButton.click();

    await app.workflows.addStep("create_pull_request");
    await app.workflows.attachToStep(0, "attach:review_sub_workflow");

    await app.workflows.addSubWorkflowStep("commit_push");
    await app.workflows.addSubWorkflowStep("update_pr_description");
    await expect(app.workflows.reviewStepNodes).toHaveCount(2);

    await app.workflows.drawer
      .getByLabel(/Step Label/)
      .fill("Sync PR Description");
    await app.workflows.openAddContext();
    await app.workflows.blackboardBranch("steps.code_review_event").click();
    await app.workflows
      .blackboardLeaf("steps.code_review_event.output")
      .click();
    await app.workflows.blackboardAddButton.click();
    await expect(
      app.workflows.drawer.getByLabel("Update Instructions Prompt"),
    ).toHaveValue(/\{steps\.code_review_event\.output\}$/);
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer
      .getByLabel("Update Instructions Prompt")
      .fill("Summarize review changes: {steps.code_review_event.output}");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const rev1Edge = edges.find(
      (e) =>
        e.source_node_key === "step_1" && e.event === "code_review_assigned",
    );
    const rev2Edge = edges.find(
      (e) =>
        e.source_node_key === rev1Edge?.target_node_key &&
        e.event === "completed",
    );
    const rev1 = nodes.find((n) => n.node_key === rev1Edge?.target_node_key);
    const rev2 = nodes.find((n) => n.node_key === rev2Edge?.target_node_key);
    expect([rev1?.node_type, rev2?.node_type]).toEqual([
      "commit_push",
      "update_pr_description",
    ]);
    expect(rev2).toMatchObject({
      node_type: "update_pr_description",
      label: "Sync PR Description",
      update_pr_description_config: {
        prompt: "Summarize review changes: {steps.code_review_event.output}",
        agent: "local",
      },
    });
  });

  test("renders horizontal review sub-workflows from the PR step with cost, duration, error isolation, and review detail drawer", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1);
    const reviewSteps = [
      {
        id: 201,
        task_id: 1,
        step_key: "review_901_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        subtitle: "2 comments · request changes",
        logs: "Review summary by @alice:\nPlease handle null tokens.",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 901,
          review_type: "request_changes",
          reviewer_login: "alice",
          review_body: [
            "Please handle **null tokens** before redirecting.",
            "",
            "See [auth guide](https://example.com/auth) and avoid <script>alert(1)</script>.",
          ].join("\n"),
          comments: [
            {
              id: 5001,
              author: "alice",
              body: [
                "Guard against `undefined` session here.",
                "",
                "```js",
                "const token = session?.token;",
                "```",
                "",
                "[unsafe](javascript:alert(1))",
              ].join("\n"),
              path: "src/auth/redirect.js",
              line: 42,
              diff_hunk: [
                "@@ -40,3 +40,4 @@ function redirect() {",
                " const user = getUser();",
                "-const token = session.token;",
                "+const token = session?.token;",
              ].join("\n"),
            },
          ],
          comment_count: 2,
          submitted_at: "2026-12-01T10:05:00Z",
          html_url: "https://github.com/acme/web/pull/42#pullrequestreview-901",
        }),
        started_at: "2026-12-01T10:05:00Z",
        completed_at: "2026-12-01T10:05:00Z",
        created_at: "2026-12-01T10:05:00Z",
      },
      {
        id: 202,
        task_id: 1,
        step_key: "review_901_step_1",
        step_type: "ai_agent",
        title: "Address Review Feedback",
        status: "completed",
        subtitle: "Claude Code (sonnet)",
        logs: "Fixed null token guard.\n",
        config_json: null,
        started_at: "2026-12-01T10:05:05Z",
        completed_at: "2026-12-01T10:06:05Z",
        created_at: "2026-12-01T10:05:05Z",
      },
      {
        id: 203,
        task_id: 1,
        step_key: "review_901_step_2",
        step_type: "script",
        title: "Verify Tests",
        status: "completed",
        subtitle: "pnpm test",
        logs: "All tests passed.\n",
        config_json: null,
        started_at: "2026-12-01T10:06:05Z",
        completed_at: "2026-12-01T10:06:20Z",
        created_at: "2026-12-01T10:06:05Z",
      },
      {
        id: 204,
        task_id: 1,
        step_key: "review_902_step_0",
        step_type: "pr_review",
        title: "PR Review · @bob",
        status: "completed",
        subtitle: "1 comment · comments",
        logs: "Nit: check lint formatting.",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 902,
          review_type: "comments",
          reviewer_login: "bob",
          review_body: "Nit: check lint formatting.",
          comments: [],
          comment_count: 1,
          submitted_at: "2026-12-01T10:07:00Z",
          html_url: "https://github.com/acme/web/pull/42#pullrequestreview-902",
        }),
        started_at: "2026-12-01T10:07:00Z",
        completed_at: "2026-12-01T10:07:00Z",
        created_at: "2026-12-01T10:07:00Z",
      },
      {
        id: 205,
        task_id: 1,
        step_key: "review_902_step_1",
        step_type: "script",
        title: "Run Lint",
        status: "failed",
        subtitle: "pnpm lint",
        logs: "ESLint error: unused var\n",
        config_json: null,
        started_at: "2026-12-01T10:07:02Z",
        completed_at: "2026-12-01T10:07:22Z",
        created_at: "2026-12-01T10:07:02Z",
      },
    ];

    const seed = createPopulatedSeed({
      stepsByTask: { 1: [...baseSteps, ...reviewSteps] },
      telemetryByTask: {
        1: [
          createTelemetry({ task_id: 1 }),
          {
            id: 22,
            task_id: 1,
            step_key: "review_901_step_1",
            claude_session_id: "sess-rev-901",
            cost_usd: 0.35,
            skills: [],
            mcp_used: false,
            base_commit: "abc123",
            diff_snapshot: "",
            updated_at: "2026-12-01T10:06:05Z",
            created_at: "2026-12-01T10:05:05Z",
          },
          {
            id: 23,
            task_id: 1,
            step_key: "review_902_step_1",
            claude_session_id: null,
            cost_usd: 0.05,
            skills: [],
            mcp_used: false,
            base_commit: "abc123",
            diff_snapshot: "",
            updated_at: "2026-12-01T10:07:22Z",
            created_at: "2026-12-01T10:07:02Z",
          },
        ],
      },
    });

    await app.boot(seed);

    await expect(app.timeline.reviewBranches).toHaveCount(2);

    // Branch 1 (review 901): completed, request changes, 2 comments, 1m 15s, $0.35
    await expect(app.timeline.reviewBranchType(0)).toHaveText(
      "request changes",
    );
    await expect(app.timeline.reviewBranchCommentCount(0)).toHaveText(
      "2 comments",
    );
    await expect(app.timeline.reviewBranchDuration(0)).toHaveText("1m 15s");
    await expect(app.timeline.reviewBranchCost(0)).toHaveText("$0.35");

    // Verify horizontal layout of review step -> sub-step 1 -> sub-step 2
    const reviewStep1Box = await app.timeline.reviewBranchStep(0).boundingBox();
    const subStep1Box = await app.timeline
      .reviewBranchSubSteps(0)
      .nth(0)
      .boundingBox();
    const subStep2Box = await app.timeline
      .reviewBranchSubSteps(0)
      .nth(1)
      .boundingBox();
    expect(reviewStep1Box).toBeTruthy();
    expect(subStep1Box).toBeTruthy();
    expect(subStep2Box).toBeTruthy();
    expect(reviewStep1Box.x).toBeLessThan(subStep1Box.x);
    expect(subStep1Box.x).toBeLessThan(subStep2Box.x);
    expect(Math.abs(reviewStep1Box.y - subStep1Box.y)).toBeLessThan(20);
    expect(Math.abs(subStep1Box.y - subStep2Box.y)).toBeLessThan(20);

    // Branch 2 (review 902): failed step isolated, comments, 1 comment, 20s, $0.05
    await expect(app.timeline.reviewBranchType(1)).toHaveText("comments");
    await expect(app.timeline.reviewBranchCommentCount(1)).toHaveText(
      "1 comment",
    );
    await expect(app.timeline.reviewBranchDuration(1)).toHaveText("20s");
    await expect(app.timeline.reviewBranchCost(1)).toHaveText("$0.05");
    await expect(app.timeline.reviewBranchSubSteps(1).first()).toHaveAttribute(
      "data-step-status",
      "failed",
    );

    // Click the review step card -> opens PrReviewDetailDrawer with full details and comments
    await app.timeline.openReviewBranchDetails(0);
    await expect(app.drawer.prReview.root).toBeVisible();
    await expect(app.drawer.prReview.reviewType).toHaveText("request changes");
    await expect(app.drawer.prReview.commentCount).toHaveText("2 comments");
    await expect(app.drawer.prReview.body).toContainText(
      "Please handle null tokens before redirecting.",
    );
    await expect(app.drawer.prReview.body.locator("strong")).toHaveText(
      "null tokens",
    );
    await expect(
      app.drawer.prReview.body.locator('a[href="https://example.com/auth"]'),
    ).toHaveText("auth guide");
    await expect(app.drawer.prReview.body.locator("script")).toHaveCount(0);

    await expect(app.drawer.prReview.commentItems).toHaveCount(1);
    await expect(app.drawer.prReview.root).toContainText(
      "src/auth/redirect.js:42",
    );
    await expect(app.drawer.prReview.root).toContainText(
      "Guard against undefined session here.",
    );

    const commentBody = app.drawer.prReview.commentBodies.first();
    await expect(commentBody.locator("code").first()).toHaveText("undefined");
    const commentCodeKeyword = commentBody
      .locator("pre code .sh__token--keyword")
      .first();
    await expect(commentCodeKeyword).toHaveText("const");
    await expect(commentCodeKeyword).toHaveCSS("color", "rgb(196, 181, 253)");
    await expect(commentBody.locator("a")).toHaveCount(0);

    // Verify diff hunk lines, background tokens, and syntax highlighting
    await expect(app.drawer.prReview.diffHunks).toHaveCount(1);
    await expect(app.drawer.prReview.diffLines).toHaveCount(4);
    const hunkLine = app.drawer.prReview.diffLinesByType("hunk").first();
    const addLine = app.drawer.prReview.diffLinesByType("add").first();
    const delLine = app.drawer.prReview.diffLinesByType("del").first();
    const contextLine = app.drawer.prReview.diffLinesByType("context").first();
    await expect(hunkLine).toBeVisible();
    await expect(addLine).toBeVisible();
    await expect(delLine).toBeVisible();
    await expect(contextLine).toBeVisible();

    await expect(hunkLine).toHaveCSS(
      "background-color",
      "rgba(14, 165, 233, 0.15)",
    );

    await expect(addLine).toHaveCSS(
      "background-color",
      "rgba(16, 185, 129, 0.1)",
    );
    await expect(delLine).toHaveCSS(
      "background-color",
      "rgba(244, 63, 94, 0.1)",
    );
    await expect(contextLine).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

    const diffKeyword = addLine.locator(".sh__token--keyword").first();
    await expect(diffKeyword).toHaveText("const");
    await expect(diffKeyword).toHaveCSS("color", "rgb(196, 181, 253)");
  });
});
