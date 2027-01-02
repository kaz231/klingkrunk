import {
  createPopulatedSeed,
  createTaskSteps,
  createTelemetry,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F11 — PR Review Sub-Workflows", () => {
  test("defines and saves a review event branch on create_pull_request nodes while excluding github_mcp nodes", async ({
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
      app.workflows.addDialogEvent("code_review_assigned"),
    ).toHaveCount(0);
    await app.workflows.cancelAddButton.click();

    await app.workflows.addStep("create_pull_request");
    await app.workflows.addBranchFromStep(1, {
      event: "code_review_assigned",
      stepType: "script",
      mode: "parallel",
    });
    await expect(app.workflows.stepNodes).toHaveCount(3);
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const { nodes, edges } = createCalls[0].args;
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes.map((n) => n.node_type)).toEqual([
      "github_mcp",
      "create_pull_request",
      "script",
    ]);
    expect(stepNodes[2].command).toBe("pnpm test");
    const reviewEdges = edges.filter((e) => e.event === "code_review_assigned");
    expect(reviewEdges).toHaveLength(1);
    expect(reviewEdges[0]).toMatchObject({
      source_node_key: stepNodes[1].node_key,
      target_node_key: stepNodes[2].node_key,
      event: "code_review_assigned",
    });
  });

  test("adds Update PR Description after Commit & Push on a code_review_assigned branch", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Description Sync");

    await app.workflows.addStep("create_pull_request");
    await app.workflows.addBranchFromStep(0, {
      event: "code_review_assigned",
      stepType: "commit_push",
      mode: "parallel",
    });
    await app.workflows.addBranchFromStep(1, {
      event: "completed",
      stepType: "update_pr_description",
      mode: "insert",
    });
    await expect(app.workflows.stepNodes).toHaveCount(3);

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
    const stepNodes = nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes.map((n) => n.node_type)).toEqual([
      "create_pull_request",
      "commit_push",
      "update_pr_description",
    ]);
    expect(stepNodes[2]).toMatchObject({
      node_type: "update_pr_description",
      label: "Sync PR Description",
      update_pr_description_config: {
        prompt: "Summarize review changes: {steps.code_review_event.output}",
        agent: "claude",
      },
    });
    expect(edges).toContainEqual({
      source_node_key: stepNodes[0].node_key,
      event: "code_review_assigned",
      target_node_key: stepNodes[1].node_key,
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

    await expect(app.timeline.edgeLabels).toHaveCount(0);

    await app.timeline.hoverStepByKey("workflow_step_2");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Code review" }),
    ).toHaveCount(2);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Code review" }).first(),
    ).toBeVisible();

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);

    // Hovering a review edge path reveals and highlights its label, and leaving hides it
    const review2EdgePath = app.timeline.edgePathFor(
      "workflow_step_2",
      "review_902_step_0",
    );
    await app.timeline.hoverEdgePath(review2EdgePath);
    await expect(
      app.timeline.edgeLabelFor("workflow_step_2", "review_902_step_0"),
    ).toBeVisible();
    await expect(review2EdgePath).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);

    const reviewStep1 = app.timeline.stepByKey("review_901_step_0");
    const subStep1 = app.timeline.stepByKey("review_901_step_1");
    const subStep2 = app.timeline.stepByKey("review_901_step_2");
    await expect(reviewStep1).toContainText("PR Review · @alice");
    await expect(subStep1).toContainText("$0.35");

    // Verify horizontal layout of review step -> sub-step 1 -> sub-step 2
    const reviewStep1Box = await reviewStep1.boundingBox();
    const subStep1Box = await subStep1.boundingBox();
    const subStep2Box = await subStep2.boundingBox();
    expect(reviewStep1Box).toBeTruthy();
    expect(subStep1Box).toBeTruthy();
    expect(subStep2Box).toBeTruthy();
    expect(reviewStep1Box.x).toBeLessThan(subStep1Box.x);
    expect(subStep1Box.x).toBeLessThan(subStep2Box.x);
    expect(Math.abs(reviewStep1Box.y - subStep1Box.y)).toBeLessThan(20);
    expect(Math.abs(subStep1Box.y - subStep2Box.y)).toBeLessThan(20);

    // Branch 2 (review 902): failed step isolated, $0.05
    const review2SubStep = app.timeline.stepByKey("review_902_step_1");
    await expect(review2SubStep).toContainText("$0.05");
    await expect(review2SubStep).toHaveAttribute("data-step-status", "failed");

    // Click the review step card -> opens PrReviewDetailDrawer with full details and comments
    await reviewStep1.click();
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
