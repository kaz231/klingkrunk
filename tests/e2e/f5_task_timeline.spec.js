import {
  createCommitPushStep,
  createPopulatedSeed,
  createPrDetails,
  createTask,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F5 Task Execution Timeline Core Flows", () => {
  test("T1.1 Timeline rendering, worktree step, workflow duration & cost pills, and telemetry badges", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await expect(app.timeline.heading).toBeVisible();
    await expect(
      app.timeline.main.getByText(
        "Click any step to inspect its log stream in the right sidebar.",
      ),
    ).toBeVisible();

    // Workflow header pills: Duration (2m 30s across workflow steps) & Cost ($0.1425 -> $0.14)
    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /Duration\s+2m 30s\s+·\s+Completed/,
      }),
    ).toBeVisible();
    await expect(app.timeline.workflowCostPill).toHaveText(
      /Workflow cost \$0\.14/,
    );

    // Step ordering: Worktree created -> Implement ticket -> Open Pull Request
    await expect(app.timeline.steps.nth(0)).toContainText("Worktree created");
    await expect(app.timeline.steps.nth(1)).toContainText("Implement ticket");
    await expect(app.timeline.steps.nth(2)).toContainText("Open Pull Request");
    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect(
      app.timeline.main.getByText(
        "feat/SF-101-fix-auth-redirect · /Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
      ),
    ).toBeVisible();

    const step1Card = app.timeline.stepCard("Implement ticket");
    await expect(step1Card).toContainText("Completed");
    await expect(step1Card).toContainText("1m 30s");
    await expect(step1Card).toContainText("$0.14");
    await expect(step1Card).toContainText("2 skills used");
    await expect(step1Card).toContainText("MCP used");

    // Hover skills pill reveals tooltip list
    await step1Card.getByText("2 skills used").hover();
    const tooltip = step1Card.getByRole("tooltip");
    await expect(tooltip).toContainText("Skills used");
    await expect(tooltip).toContainText("svelte-5");
    await expect(tooltip).toContainText("playwright-e2e");

    const step2Card = app.timeline.stepCard("Open Pull Request");
    await expect(step2Card).toContainText("Completed");
    await expect(step2Card).toContainText("30s");
  });

  test("T1.1b Svelte Flow canvas renders vertical layout, dots background, directed edges, step selection, and zoom controls", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await expect(app.timeline.flowCanvas).toBeVisible();
    await expect(app.timeline.flowBackground).toBeVisible();
    await expect(app.timeline.controls).toBeVisible();
    await expect(app.timeline.flowEdges).toHaveCount(4);

    // Subtle dots background uses design system token (--ui-border-default = #334155 -> rgb(51, 65, 85))
    const dotPattern = app.timeline.flowBackground.locator(
      ".svelte-flow__background-pattern.dots",
    );
    await expect(dotPattern).toHaveCSS("fill", "rgb(51, 65, 85)");

    // Vertical top-to-bottom layout on main spine starting at input task start node
    const startBox = await app.timeline.startNode.boundingBox();
    const step0Box = await app.timeline.steps.nth(0).boundingBox();
    const step1Box = await app.timeline.steps.nth(1).boundingBox();
    const step2Box = await app.timeline.steps.nth(2).boundingBox();
    expect(startBox).toBeTruthy();
    expect(step0Box).toBeTruthy();
    expect(step1Box).toBeTruthy();
    expect(step2Box).toBeTruthy();
    expect(startBox.y).toBeLessThan(step0Box.y);
    expect(step0Box.y).toBeLessThan(step1Box.y);
    expect(step1Box.y).toBeLessThan(step2Box.y);
    expect(Math.abs(startBox.x - step0Box.x)).toBeLessThan(5);
    expect(Math.abs(step0Box.x - step1Box.x)).toBeLessThan(5);
    expect(Math.abs(step1Box.x - step2Box.x)).toBeLessThan(5);

    const readViewportTransform = async () =>
      app.timeline.flowViewport.evaluate((el) => {
        const transform = el.style.transform || "";
        const translateMatch = /translate\(([^,]+)px,\s*([^)]+)px\)/.exec(
          transform,
        );
        const scaleMatch = /scale\(([^)]+)\)/.exec(transform);
        return {
          x: translateMatch ? Number(translateMatch[1]) : 0,
          y: translateMatch ? Number(translateMatch[2]) : 0,
          scale: scaleMatch ? Number(scaleMatch[1]) : 1,
        };
      });

    const initialTransform = await readViewportTransform();
    await app.timeline.zoomInButton.click();
    await expect
      .poll(async () => (await readViewportTransform()).scale)
      .toBeGreaterThan(initialTransform.scale);

    const zoomedInTransform = await readViewportTransform();
    await app.timeline.zoomOutButton.click();
    await expect
      .poll(async () => (await readViewportTransform()).scale)
      .toBeLessThan(zoomedInTransform.scale);

    // Dragging the canvas pane pans the viewport
    const beforePan = await readViewportTransform();
    const canvasBox = await app.timeline.flowCanvas.boundingBox();
    expect(canvasBox).toBeTruthy();
    await app.page.mouse.move(canvasBox.x + 24, canvasBox.y + 24);
    await app.page.mouse.down();
    await app.page.mouse.move(canvasBox.x + 124, canvasBox.y + 84, {
      steps: 5,
    });
    await app.page.mouse.up();
    await expect
      .poll(async () => (await readViewportTransform()).x)
      .toBeGreaterThan(beforePan.x + 20);

    await app.timeline.fitViewButton.click();
    await expect(app.timeline.steps.nth(1)).toBeVisible();

    // Selecting a step node on the flow canvas opens the logs drawer
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText("Updated auth.js");
  });

  test("T1.1c Start node shows task key, truncates long title, and opens task drawer on click", async ({
    app,
  }) => {
    const longSummary =
      "Implement a remarkably long authentication redirect safeguard across every callback route without overflowing the start node container";
    const taskWithDetails = createTask({
      id: 1,
      issue_key: "SF-218",
      issue_summary: longSummary,
      issue_description: "Detailed task description for start node drawer.",
      issue_url: "https://acme.atlassian.net/browse/SF-218",
    });
    const taskWithoutDetails = createTask({
      id: 2,
      issue_key: "SF-219",
      issue_summary: "Task without cached description or URL",
      issue_description: "",
      issue_url: null,
      worktree_name: "feat-SF-219",
      worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-219",
    });

    await app.boot(
      createPopulatedSeed({
        tasks: [taskWithDetails, taskWithoutDetails],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
        },
      }),
    );

    await app.sidebar.selectTask("SF-218");
    await expect(app.timeline.startNode).toBeVisible();
    await expect(app.timeline.startKey).toHaveText("SF-218");
    await expect(app.timeline.startSummary).toHaveText(longSummary);

    const summaryMetrics = await app.timeline.startSummary.evaluate((el) => {
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      return {
        textOverflow: style.textOverflow,
        overflowX: style.overflowX,
        whiteSpace: style.whiteSpace,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    });
    expect(summaryMetrics.textOverflow).toBe("ellipsis");
    expect(summaryMetrics.overflowX).toBe("hidden");
    expect(summaryMetrics.whiteSpace).toBe("nowrap");
    expect(summaryMetrics.scrollWidth).toBeGreaterThan(
      summaryMetrics.clientWidth,
    );

    await expect(app.timeline.startButton).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(app.timeline.startNode).not.toContainText("View task →");

    await app.timeline.openTaskDetails();

    await expect(app.timeline.startButton).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(app.timeline.startButton).toHaveCSS(
      "border-top-color",
      "rgb(14, 165, 233)",
    );

    const drawer = app.drawer.issue;
    await expect(drawer.root).toBeVisible();
    await expect(drawer.root).toContainText("Jira Issue · SF-218");
    await expect(drawer.root).toContainText(longSummary);
    await expect(drawer.root).toContainText(
      "Detailed task description for start node drawer.",
    );
    await expect(drawer.link(/Open/)).toHaveAttribute(
      "href",
      "https://acme.atlassian.net/browse/SF-218",
    );

    await drawer.close();
    await expect(drawer.root).toBeHidden();
    await expect(app.timeline.startButton).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Switch to second task with empty description and missing issue_url
    await app.sidebar.selectTask("SF-219");
    await expect(app.timeline.startKey).toHaveText("SF-219");

    await app.timeline.openTaskDetails();
    await expect(drawer.root).toBeVisible();
    await expect(drawer.root).toContainText("Jira Issue · SF-219");
    await expect(drawer.root).toContainText(
      "Task without cached description or URL",
    );
    await expect(drawer.root).toContainText(/No description cached/);
    await expect(drawer.link(/Open/)).toHaveCount(0);
  });

  test("T1.2 Live workflow execution via Tauri events updates status, logs, telemetry, and PR summary", async ({
    app,
  }) => {
    const task = createTask({ id: 1, pr_url: null });
    const pendingSteps = createTaskSteps(1, {
      workflow_step_1: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
      workflow_step_2: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
        subtitle: null,
      },
    });
    const seed = createPopulatedSeed({
      tasks: [task],
      stepsByTask: { 1: pendingSteps },
      telemetryByTask: { 1: [] },
      prDetailsByTask: {},
      prDetailsByUrl: {},
    });

    await app.boot(seed);

    await expect(app.timeline.main.getByText("Pending").first()).toBeVisible();
    await expect(app.timeline.main.getByText(/Workflow cost/)).toHaveCount(0);

    // Step 1 transitions to in_progress
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[1],
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: null,
      },
    });
    await expect(
      app.timeline.main.getByText("In progress", { exact: true }),
    ).toBeVisible();
    await expect(
      app.timeline.workflowDurationPill.filter({ hasText: /^Started / }),
    ).toBeVisible();

    // Stream log chunks and inspect step logs drawer
    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Running tests...\n",
    });
    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "All assertions passed.\n",
    });

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText("Running tests...");
    await expect(app.drawer.logs.output).toContainText(
      "All assertions passed.",
    );

    // Telemetry event with sub-cent cost ($0.0055 -> 4 decimals)
    await app.emitEvent("task-telemetry-updated", {
      id: 99,
      task_id: 1,
      step_key: "workflow_step_1",
      claude_session_id: "sess-live-1",
      cost_usd: 0.0055,
      skills: [{ name: "rust-testing", trigger: "invoked", failed: false }],
      mcp_used: true,
      base_commit: "deadbeef",
      diff_snapshot: createUnifiedDiff(),
      updated_at: "2026-11-28T10:02:00Z",
      created_at: "2026-11-28T10:01:00Z",
    });

    await expect(
      app.timeline.main.getByText("Workflow cost $0.0055"),
    ).toBeVisible();
    await expect(app.timeline.main.getByText("1 skill used")).toBeVisible();
    await expect(app.timeline.main.getByText("MCP used")).toBeVisible();

    // Complete step 1 & step 2, then emit task-pr-updated
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[1],
        status: "completed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[3],
        status: "completed",
        subtitle: "https://github.com/acme/klingkrunk/pull/88",
        started_at: "2026-11-28T10:02:05Z",
        completed_at: "2026-11-28T10:02:35Z",
      },
    });

    await app.clearCalls();
    const prDetails = createPrDetails({
      url: "https://github.com/acme/klingkrunk/pull/88",
    });
    await app.overrideCommand("get_task_pr_details", { result: prDetails });
    await app.emitEvent("task-pr-updated", {
      taskId: 1,
      prUrl: "https://github.com/acme/klingkrunk/pull/88",
    });

    await expect
      .poll(async () => (await app.getCalls("get_task_pr_details")).length)
      .toBeGreaterThanOrEqual(1);
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();
    await expect(app.timeline.main.getByText("Checks failed")).toBeVisible();
  });

  test("T1.3 Step card click/keyboard selection opens Logs drawer and Review button opens Diff Review", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
    );

    const step1Card = app.timeline.stepCard("Implement ticket");
    await expect(
      step1Card.getByRole("button", { name: "Review", exact: true }),
    ).toHaveCount(0);

    // Keyboard Enter directly on card opens Logs drawer
    await step1Card.focus();
    await app.page.keyboard.press("Enter");

    await expect(app.drawer.logs.root).toBeVisible();
    await expect(step1Card).toHaveAttribute("aria-pressed", "true");
    await expect(step1Card).not.toContainText(/View(ing)? logs/);
    await expect(step1Card).toHaveCSS("border-top-color", "rgb(14, 165, 233)");
    await expect(app.drawer.logs.output).toContainText("Updated auth.js");

    // Keyboard Enter on nested Review button of commit_push step opens Diff Review without switching back to logs
    const commitCard = app.timeline.stepCard("Commit changes");
    const reviewBtn = commitCard.getByRole("button", { name: "Review" });
    await reviewBtn.focus();
    await app.page.keyboard.press("Enter");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect(app.drawer.diff.root).toContainText(
      "Review Changes · Commit changes",
    );

    // Space on Worktree created card switches back to logs
    const worktreeCard = app.timeline.stepCard("Worktree created");
    await expect(worktreeCard).toHaveAttribute("aria-pressed", "false");
    await worktreeCard.focus();
    await app.page.keyboard.press("Space");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(worktreeCard).toHaveAttribute("aria-pressed", "true");
    await expect(step1Card).toHaveAttribute("aria-pressed", "false");
    await expect(worktreeCard).not.toContainText(/View(ing)? logs/);
  });

  test("T1.4 Failed workflow step 'Retry from here' and legacy project_setup 'Re-run'", async ({
    app,
    openAppPage,
  }) => {
    const steps = [
      {
        id: 10,
        task_id: 1,
        step_key: "worktree_created",
        step_type: "worktree",
        title: "Worktree created",
        status: "completed",
        subtitle: "feat/SF-101-fix-auth-redirect",
        logs: "",
        config_json: null,
        started_at: "2026-11-28T10:00:00Z",
        completed_at: "2026-11-28T10:00:05Z",
        created_at: "2026-11-28T10:00:00Z",
      },
      {
        id: 11,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Install deps",
        status: "completed",
        subtitle: "pnpm install",
        logs: "Installed 400 packages\n",
        config_json: null,
        started_at: "2026-11-28T10:00:05Z",
        completed_at: "2026-11-28T10:00:25Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 12,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Run tests",
        status: "failed",
        subtitle: "pnpm test",
        logs: "FAIL src/auth.test.js\n",
        config_json: null,
        started_at: "2026-11-28T10:00:25Z",
        completed_at: "2026-11-28T10:00:40Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 13,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "create_pull_request",
        title: "Open Pull Request",
        status: "pending",
        subtitle: null,
        logs: "",
        config_json: null,
        started_at: null,
        completed_at: null,
        created_at: "2026-11-28T10:00:05Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: { 1: steps },
        telemetryByTask: {
          1: [createTelemetry({ step_key: "workflow_step_2", cost_usd: 0.25 })],
        },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );

    const step2Card = app.timeline.stepCard("Run tests");
    await expect(step2Card).toContainText("Failed");
    await app.timeline.retryFromHere("Run tests");

    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    const retryCalls = await app.getCalls("retry_task_workflow");
    expect(retryCalls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_2",
    });

    // Step 1 stays Completed; step 2 & step 3 reset to Pending; Logs drawer opens on Run tests
    await expect(app.timeline.stepCard("Install deps")).toContainText(
      "Completed",
    );
    await expect(step2Card).toContainText("Pending");
    await expect(app.timeline.stepCard("Open Pull Request")).toContainText(
      "Pending",
    );
    await expect(app.drawer.logs.root).toContainText("Run tests");

    // Legacy project_setup step Re-run button (fresh page)
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 2, issue_key: "SF-102", pr_url: null })],
        stepsByTask: {
          2: [
            {
              id: 20,
              task_id: 2,
              step_key: "worktree_created",
              step_type: "worktree",
              title: "Worktree created",
              status: "completed",
              subtitle: "feat/SF-102",
              logs: "",
              config_json: null,
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
              created_at: "2026-11-28T10:00:00Z",
            },
            {
              id: 21,
              task_id: 2,
              step_key: "project_setup",
              step_type: "script",
              title: "Project setup",
              status: "completed",
              subtitle: "pnpm setup",
              logs: "Setup done\n",
              config_json: null,
              started_at: "2026-11-28T10:00:05Z",
              completed_at: "2026-11-28T10:00:15Z",
              created_at: "2026-11-28T10:00:05Z",
            },
          ],
        },
        telemetryByTask: { 2: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );

    const setupCard = appB.timeline.stepCard("Project setup");
    await setupCard.getByRole("button", { name: "Re-run" }).click();
    await expect
      .poll(async () => (await appB.getCalls("rerun_task_setup")).length)
      .toBe(1);
    const setupCalls = await appB.getCalls("rerun_task_setup");
    expect(setupCalls[0].args).toEqual({ taskId: 2 });
    await expect(setupCard).toContainText("In progress");
  });

  test("T1.5 Slack notification sidekick Retry transition and Claude Session resume terminal", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1_notify: {
            status: "failed",
            completed_at: null,
          },
        }),
      },
    });
    await app.boot(seed);

    const slackCard = app.timeline.stepCard("Slack notification");
    await expect(slackCard).toContainText("Slack");
    await expect(slackCard).toContainText("Failed");

    await slackCard.getByRole("button", { name: "Retry" }).click();
    await expect
      .poll(
        async () =>
          (await app.getCalls("retry_slack_notification_step")).length,
      )
      .toBe(1);
    const slackRetryCalls = await app.getCalls("retry_slack_notification_step");
    expect(slackRetryCalls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1_notify",
    });

    // Backend emits task-step-updated to move Slack badge to Sent
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...seed.stepsByTask[1][2],
        status: "completed",
        completed_at: "2026-11-28T10:04:00Z",
      },
    });
    await expect(slackCard).toContainText("Sent");

    // Click Claude Session button to resume session in embedded terminal
    await expect(app.timeline.claudeSessionButton).toHaveAttribute(
      "title",
      "Resume Claude Code session (sess-claude-abc123)",
    );
    await app.timeline.resumeClaudeSession();

    await expect(app.taskTabs.tab(/Claude Session/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect
      .poll(async () => (await app.getCalls("write_terminal")).length)
      .toBeGreaterThanOrEqual(1);
    const spawnCalls = await app.getCalls("spawn_terminal");
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await app.getCalls("write_terminal");
    expect(writeCalls[0].args.data).toBe(
      "claude --resume 'sess-claude-abc123'\n",
    );
    await expect(app.toast.root).toHaveCount(0);
  });

  test("T1.6 PR merged final step -> Archive & Remove Worktree -> archived read-only timeline", async ({
    app,
  }) => {
    const mergedPr = createPrDetails({ state: "merged" });
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("get_task_pr_details", { result: mergedPr }),
      },
    );

    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "merged",
      merged: true,
      draft: false,
      mergeable: null,
      head_sha: "abc123",
      review_status: "approved",
      ci_status: "passed",
      requested_reviewers: [],
      github_updated_at: "2026-11-28T10:30:00Z",
      last_error: null,
    });

    await expect(app.timeline.prMergedHeading).toBeVisible();
    await expect(app.timeline.main.getByText("Final step")).toBeVisible();

    await app.timeline.archiveAndRemoveWorktree();

    await expect
      .poll(async () => (await app.getCalls("archive_task")).length)
      .toBe(1);
    const archiveCalls = await app.getCalls("archive_task");
    expect(archiveCalls[0].args).toEqual({ taskId: 1, forceWorktree: false });

    await expect(app.timeline.archivedFinalHeading).toBeVisible();
    await expect(app.taskHeader.archivedBadge).toBeVisible();

    // Mutating actions hidden on archived task while Review remains available
    await expect(app.timeline.claudeSessionButton).toHaveCount(0);
    await expect(app.taskHeader.openTerminalButton).toHaveCount(0);
    await expect(app.taskTabs.newTerminalButton).toHaveCount(0);
    await app.taskHeader.openActionsMenu();
    await expect(app.taskHeader.archiveMenuItem).toHaveCount(0);
    await expect(app.taskHeader.deleteMenuItem).toBeVisible();
    await expect(
      app.timeline.main
        .getByRole("button", { name: "Review", exact: true })
        .first(),
    ).toBeVisible();
  });

  test("T1.7 PR comments badge shows neutral slate styling for partial resolution and green emerald when all resolved", async ({
    app,
  }) => {
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const partialPr = createPrDetails({
      url: prUrl,
      comments_count: 6,
      resolved_comments_count: 3,
      review_threads_count: 5,
      comments: [
        {
          id: 701,
          author: "reviewer1",
          body: "General discussion comment.",
          created_at: "2026-11-28T10:14:00Z",
          html_url: `${prUrl}#issuecomment-701`,
          path: null,
          line: null,
          kind: "issue",
          is_resolved: null,
        },
        {
          id: 702,
          author: "reviewer2",
          body: "Fixed null check.",
          created_at: "2026-11-28T10:15:00Z",
          html_url: `${prUrl}#discussion_r702`,
          path: "src/auth.js",
          line: 12,
          kind: "review",
          is_resolved: true,
        },
        {
          id: 703,
          author: "reviewer2",
          body: "Please add an assertion here.",
          created_at: "2026-11-28T10:16:00Z",
          html_url: `${prUrl}#discussion_r703`,
          path: "src/auth.js",
          line: 42,
          kind: "review",
          is_resolved: false,
        },
      ],
    });

    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: { 1: partialPr },
        prDetailsByUrl: { [prUrl]: partialPr },
      }),
    );

    const badge = app.timeline.prCommentsBadge;
    await expect(badge).toHaveText("3/5 resolved");
    await expect(badge).toHaveAttribute("data-variant", "neutral");
    await expect(badge).toHaveClass(/bg-surface-elevated/);
    await expect(badge).not.toHaveClass(/bg-status-success-subtle/);

    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.commentsBadge).toHaveText("3/5 resolved");
    await expect(app.drawer.pr.commentsBadge).toHaveAttribute(
      "data-variant",
      "neutral",
    );
    await expect(app.drawer.pr.commentsBadge).toHaveClass(
      /bg-surface-elevated/,
    );
    await expect(app.drawer.pr.commentsBadge).not.toHaveClass(
      /bg-status-success-subtle/,
    );
    await expect(
      app.drawer.pr.commentResolutionBadges("Resolved"),
    ).toBeVisible();
    await expect(
      app.drawer.pr.commentResolutionBadges("Unresolved"),
    ).toBeVisible();

    const allResolvedPr = createPrDetails({
      ...partialPr,
      resolved_comments_count: 5,
      review_threads_count: 5,
      comments: partialPr.comments.map((c) =>
        c.kind === "review" ? { ...c, is_resolved: true } : c,
      ),
    });
    await app.overrideCommand("get_task_pr_details", {
      result: allResolvedPr,
    });
    await app.drawer.pr.refresh();

    await expect(badge).toHaveText("5/5 resolved");
    await expect(badge).toHaveAttribute("data-variant", "success");
    await expect(badge).toHaveClass(/bg-status-success-subtle/);
    await expect(badge).not.toHaveClass(/bg-surface-elevated/);
    await expect(app.drawer.pr.commentsBadge).toHaveText("5/5 resolved");
    await expect(app.drawer.pr.commentsBadge).toHaveAttribute(
      "data-variant",
      "success",
    );
    await expect(app.drawer.pr.commentsBadge).toHaveClass(
      /bg-status-success-subtle/,
    );
    await expect(app.drawer.pr.commentsBadge).not.toHaveClass(
      /bg-surface-elevated/,
    );
    await expect(
      app.drawer.pr.commentResolutionBadges("Unresolved"),
    ).toHaveCount(0);
  });
});

test.describe("Tier 2 — F5 Task Execution Timeline Boundary & Error Cases", () => {
  test("T2.1 Failed workflow step marks workflow Failed vs failed Slack sidekick is non-halting", async ({
    app,
    openAppPage,
  }) => {
    // Sub-case A: Failed Slack sidekick while workflow steps complete
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: createTaskSteps(1, {
            workflow_step_1_notify: { status: "failed", completed_at: null },
          }),
        },
      }),
    );

    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /Duration .* · Completed/,
      }),
    ).toBeVisible();
    const slackCard = app.timeline.stepCard("Slack notification");
    await expect(slackCard).toContainText("Failed");
    await expect(
      slackCard.getByRole("button", { name: "Retry" }),
    ).toBeVisible();

    // Sub-case B: Failed workflow step with downstream pending step
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: {
          1: createTaskSteps(1, {
            workflow_step_1: {
              status: "failed",
              completed_at: "2026-11-28T10:02:30Z",
            },
            workflow_step_2: {
              status: "pending",
              started_at: null,
              completed_at: null,
              subtitle: null,
            },
          }),
        },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );

    await expect(
      appB.timeline.workflowDurationPill.filter({
        hasText: /Duration\s+.*\s+·\s+Failed/,
      }),
    ).toBeVisible();
    await expect(appB.timeline.retryFromHereButton).toBeVisible();
    await expect(appB.timeline.stepCard("Open Pull Request")).toContainText(
      "Pending",
    );
  });

  test("T2.2 IPC rejections on retry/rerun/slack-retry and ForceArchiveDialog on dirty worktree", async ({
    app,
    openAppPage,
  }) => {
    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1 })],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: { status: "failed" },
          workflow_step_1_notify: { status: "failed", completed_at: null },
        }),
      },
      prDetailsByTask: { 1: createPrDetails({ state: "merged" }) },
      prDetailsByUrl: {
        "https://github.com/acme/klingkrunk/pull/88": createPrDetails({
          state: "merged",
        }),
      },
      dirtyTaskIds: [1],
    });

    await app.boot(seed, {
      beforeGoto: async () => {
        await app.failCommand("retry_task_workflow", "Workflow engine busy");
        await app.failCommand(
          "retry_slack_notification_step",
          "Slack channel archived",
        );
      },
    });

    await app.timeline.retryFromHere();
    await expect(app.page.getByText("Workflow engine busy")).toBeVisible();
    await expect(app.timeline.retryFromHereButton).toBeEnabled();

    const slackCard = app.timeline.stepCard("Slack notification");
    await slackCard.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(app.page.getByText("Slack channel archived")).toBeVisible();

    // Legacy project_setup rerun_task_setup rejection on fresh page
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 2, issue_key: "SF-102", pr_url: null })],
        stepsByTask: {
          2: [
            {
              id: 20,
              task_id: 2,
              step_key: "project_setup",
              step_type: "script",
              title: "Project setup",
              status: "failed",
              subtitle: "pnpm setup",
              logs: "Setup failed\n",
              config_json: null,
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
              created_at: "2026-11-28T10:00:00Z",
            },
          ],
        },
        telemetryByTask: { 2: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
      {
        beforeGoto: () =>
          appB.failCommand("rerun_task_setup", "Setup script missing"),
      },
    );

    const setupCard = appB.timeline.stepCard("Project setup");
    await setupCard.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(appB.page.getByText("Setup script missing")).toBeVisible();
    await expect(
      setupCard.getByRole("button", { name: "Retry", exact: true }),
    ).toBeEnabled();

    // Dirty worktree triggers ForceArchiveDialog on Archive & Remove Worktree
    await app.timeline.archiveAndRemoveWorktree();
    const forceDialog = app.page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await expect(forceDialog).toContainText(
      "contains modified or untracked files",
    );

    await app.confirmDialog.confirm("Force Archive & Remove Worktree");
    await expect(forceDialog).toBeHidden();
    await expect(app.timeline.archivedFinalHeading).toBeVisible();
    const archiveCalls = await app.getCalls("archive_task");
    expect(archiveCalls.map((c) => c.args.forceWorktree)).toEqual([
      false,
      true,
    ]);
  });

  test("T2.3 Zero-cost, missing telemetry, null timestamps, and synthetic worktree_created fallback", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1, pr_url: null })],
      stepsByTask: {
        1: [
          {
            id: 11,
            task_id: 1,
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Implement ticket",
            status: "completed",
            subtitle: "Claude Code",
            logs: "Done",
            config_json: null,
            started_at: null,
            completed_at: null,
            created_at: "2026-11-28T10:00:00Z",
          },
        ],
      },
      telemetryByTask: {
        1: [
          createTelemetry({
            step_key: "workflow_step_1",
            cost_usd: 0,
            skills: [],
            mcp_used: false,
            claude_session_id: null,
          }),
        ],
      },
      prDetailsByTask: {},
      prDetailsByUrl: {},
    });

    await app.boot(seed);

    const step1Card = app.timeline.stepCard("Implement ticket");
    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect(app.timeline.main.getByText(/Workflow cost/)).toHaveCount(0);
    await expect(app.timeline.main.getByText(/Duration /)).toHaveCount(0);
    await expect(app.timeline.stepTime(step1Card)).toHaveCount(0);
    await expect(app.timeline.main.getByText(/\$\d/)).toHaveCount(0);
    await expect(app.timeline.main.getByText(/skill used/)).toHaveCount(0);
    await expect(app.timeline.main.getByText("MCP used")).toHaveCount(0);
    await expect(app.timeline.claudeSessionButton).toHaveCount(0);
  });

  test("T2.4 PR state transitions (Draft -> Open -> Closed -> Merged) and PR details error fallback", async ({
    app,
    openAppPage,
  }) => {
    const prBase = createPrDetails({ state: "draft" });
    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: { 1: prBase },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": prBase,
        },
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("get_task_pr_details", {
            sequence: [
              { result: { ...prBase, state: "draft" } },
              { result: { ...prBase, state: "open" } },
              { result: { ...prBase, state: "closed" } },
              { result: { ...prBase, state: "merged" } },
            ],
          }),
      },
    );
    await expect(app.timeline.main.getByText("#88 · Draft")).toBeVisible();

    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: null,
    });
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();

    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "closed",
      merged: false,
      draft: false,
      last_error: null,
    });
    await expect(app.timeline.main.getByText("#88 · Closed")).toBeVisible();
    await expect(app.timeline.prMergedHeading).toHaveCount(0);

    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(app.timeline.main.getByText("#88 · Merged")).toBeVisible();
    await expect(app.timeline.prMergedHeading).toBeVisible();

    // Sub-case B: pr-updated with last_error paired with get_task_pr_details rejection
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
      {
        beforeGoto: () =>
          appB.failCommand("get_task_pr_details", "GitHub 502 Bad Gateway"),
      },
    );

    await appB.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: "GitHub 502 Bad Gateway",
    });

    await expect(
      appB.timeline.main.getByText("PR status unavailable"),
    ).toBeVisible();
  });

  test("T2.5 Multi-task switching isolates timeline steps, telemetry costs, and PR summary", async ({
    app,
  }) => {
    const task1 = createTask({ id: 1, issue_key: "SF-101" });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Add audit log exporter",
      worktree_name: "feat-SF-202-audit-exporter",
      worktree_path:
        "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202-audit-exporter",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const seed = createPopulatedSeed({
      tasks: [task1, task2],
      stepsByTask: {
        1: createTaskSteps(1),
        2: [
          {
            id: 21,
            task_id: 2,
            step_key: "worktree_created",
            step_type: "worktree",
            title: "Worktree created",
            status: "completed",
            subtitle: "feat/SF-202",
            logs: "",
            config_json: null,
            started_at: "2026-11-28T10:00:00Z",
            completed_at: "2026-11-28T10:00:05Z",
            created_at: "2026-11-28T10:00:00Z",
          },
          {
            id: 22,
            task_id: 2,
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Generate exporter",
            status: "failed",
            subtitle: "Claude Code",
            logs: "Syntax error",
            config_json: null,
            started_at: "2026-11-28T10:00:05Z",
            completed_at: "2026-11-28T10:01:05Z",
            created_at: "2026-11-28T10:00:05Z",
          },
        ],
      },
      telemetryByTask: {
        1: [createTelemetry({ task_id: 1, cost_usd: 0.1425 })],
        2: [
          createTelemetry({
            id: 31,
            task_id: 2,
            step_key: "workflow_step_1",
            cost_usd: 1.25,
            skills: [],
            mcp_used: false,
          }),
        ],
      },
    });

    await app.boot(seed);

    await expect(
      app.timeline.main.getByText("Workflow cost $0.14"),
    ).toBeVisible();
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();

    await app.sidebar.selectTask("SF-202");

    await expect(
      app.timeline.main.getByText("Generate exporter"),
    ).toBeVisible();
    await expect(
      app.timeline.main.getByText("Workflow cost $1.25"),
    ).toBeVisible();
    await expect(app.timeline.retryFromHereButton).toBeVisible();
    await expect(app.timeline.main.getByText("#88 · Open")).toHaveCount(0);

    await app.sidebar.selectTask("SF-101");
    await expect(app.timeline.main.getByText("Implement ticket")).toBeVisible();
    await expect(
      app.timeline.main.getByText("Workflow cost $0.14"),
    ).toBeVisible();
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();
  });

  test("T2.6 open-task-pr camelCase event and task-step-updated log preservation vs reset", async ({
    app,
  }) => {
    const task1 = createTask({ id: 1, issue_key: "SF-101", pr_url: null });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "PR ready task",
      pr_url: "https://github.com/acme/klingkrunk/pull/99",
      updated_at: "2026-11-28T09:30:00Z",
    });
    const steps1 = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        logs: "",
        completed_at: null,
      },
    });
    const pr99 = createPrDetails({
      number: 99,
      title: "SF-202: PR ready task",
      url: "https://github.com/acme/klingkrunk/pull/99",
    });

    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: steps1, 2: createTaskSteps(2) },
        prDetailsByTask: { 2: pr99 },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/99": pr99,
        },
      }),
    );

    await app.timeline.openStepLogs("Implement ticket");

    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "streamed output line\n",
    });
    await expect(app.drawer.logs.output).toContainText("streamed output line");

    // task-step-updated completed with empty logs preserves streamed logs
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps1[1],
        status: "completed",
        logs: "",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await expect(app.drawer.logs.output).toContainText("streamed output line");

    // task-step-updated in_progress with null logs resets logs to empty
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps1[1],
        status: "in_progress",
        logs: null,
        completed_at: null,
      },
    });
    await expect(
      app.drawer.logs.root.getByText("Waiting for output..."),
    ).toBeVisible();

    // open-task-pr switches task to Task 2 and opens Pull request details drawer
    await app.emitEvent("open-task-pr", { taskId: 2 });
    await expect(app.pageHeading("PR ready task")).toBeVisible();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.pr.root).toContainText("Pull Request · #99");
  });

  test("T2.7 Startup hydration and multi-task pr-updated show PR status immediately without loader while manual refresh still fetches", async ({
    app,
  }) => {
    const task1 = createTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "Hydrated PR task",
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
    });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Polled background PR task",
      worktree_name: "feat-SF-202-polled-pr",
      worktree_path:
        "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202-polled-pr",
      pr_url: "https://github.com/acme/klingkrunk/pull/99",
      updated_at: "2026-11-28T09:30:00Z",
    });

    const pr88 = createPrDetails({
      number: 88,
      title: "Hydrated PR 88",
      url: task1.pr_url,
      state: "open",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 1,
      comments_count: 2,
      resolved_comments_count: 2,
      review_threads_count: 2,
    });
    const pr99Initial = createPrDetails({
      number: 99,
      title: "Polled PR 99",
      url: task2.pr_url,
      state: "open",
      checks_status: "running",
      review_status: "none",
      approvals_count: 0,
      comments_count: 1,
      resolved_comments_count: 0,
      review_threads_count: 1,
    });
    const pr99Updated = createPrDetails({
      number: 99,
      title: "Polled PR 99",
      url: task2.pr_url,
      state: "open",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 2,
      comments_count: 4,
      resolved_comments_count: 3,
      review_threads_count: 3,
    });
    const pr99Refreshed = createPrDetails({
      ...pr99Updated,
      comments_count: 6,
      resolved_comments_count: 4,
      review_threads_count: 4,
    });

    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
        },
        trackedPrStatuses: [
          {
            task_id: 1,
            pr_url: task1.pr_url,
            pr_number: 88,
            pr_state: "open",
            merged: false,
            draft: false,
            ci_status: "success",
            checks_status: "passed",
            review_status: "approved",
            last_error: null,
            details: pr88,
          },
          {
            task_id: 2,
            pr_url: task2.pr_url,
            pr_number: 99,
            pr_state: "open",
            merged: false,
            draft: false,
            ci_status: "pending",
            checks_status: "running",
            review_status: "none",
            last_error: null,
            details: pr99Initial,
          },
        ],
        prDetailsByTask: { 1: pr88, 2: pr99Updated },
        prDetailsByUrl: {
          [task1.pr_url]: pr88,
          [task2.pr_url]: pr99Refreshed,
        },
      }),
    );

    // Startup hydrated Task 1 immediately without calling get_task_pr_details or showing a loader
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();
    await expect(
      app.timeline.main.getByText("Loading PR status..."),
    ).toHaveCount(0);
    expect(await app.getCalls("get_task_pr_details")).toHaveLength(0);

    // Background pr-updated arrives for unselected Task 2
    await app.emitEvent("pr-updated", {
      task_id: 2,
      pr_url: task2.pr_url,
      pr_number: 99,
      pr_state: "open",
      merged: false,
      draft: false,
      ci_status: "success",
      checks_status: "passed",
      review_status: "approved",
      last_error: null,
      details: pr99Updated,
    });

    // Switch to Task 2 -> PR status renders immediately with no loader and no extra fetch
    await app.sidebar.selectTask("SF-202");
    await expect(app.timeline.main.getByText("#99 · Open")).toBeVisible();
    await expect(app.timeline.prChecksBadge).toContainText("Checks passed");
    await expect(app.timeline.prReviewBadge).toHaveText("2 approved");
    await expect(app.timeline.prCommentsBadge).toHaveText("3/3 resolved");
    await expect(
      app.timeline.main.getByText("Loading PR status..."),
    ).toHaveCount(0);
    expect(await app.getCalls("get_task_pr_details")).toHaveLength(0);

    // Manual refresh triggers get_task_pr_details with forceRefresh: true
    await app.timeline.prRefreshButton.click();
    await expect(app.timeline.prCommentsBadge).toHaveText("4/4 resolved");
    const prCalls = await app.getCalls("get_task_pr_details");
    expect(prCalls).toHaveLength(1);
    expect(prCalls[0].args).toEqual({
      projectId: task2.project_id,
      prUrl: task2.pr_url,
      forceRefresh: true,
    });
  });

  test("User can see interruption reason and retry an interrupted workflow step from the timeline", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1, has_in_progress_step: false })],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            title: "Implement feature",
            status: "interrupted",
            subtitle: "Interrupted by app restart",
            logs: "Working...\n[System] Step was interrupted because the application restarted or exited unexpectedly. Click Retry to run it again.\n",
          },
          workflow_step_2: {
            status: "pending",
            started_at: null,
            completed_at: null,
          },
        }),
      },
    });

    await app.boot(seed);

    const step1Card = app.timeline.stepCard("Implement feature");
    await expect(step1Card).toContainText("Interrupted");
    await expect(step1Card).toContainText("Interrupted by app restart");
    await expect(app.timeline.retryFromHereButton).toBeVisible();

    await app.timeline.retryFromHere();

    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    const retryCalls = await app.getCalls("retry_task_workflow");
    expect(retryCalls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1",
    });

    // Step resets to pending/re-running after retry_task_workflow returns
    await expect(step1Card).toContainText("Pending");
  });

  test("User can export active and archived workflow execution data from the three-dots menu", async ({
    app,
  }) => {
    const taskWithWorkflow = createTask({
      id: 1,
      issue_key: "#123",
      issue_summary: "Active export task",
    });
    const taskWithoutWorkflowName = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Fallback export task",
    });
    const graphStep = {
      id: 99,
      task_id: 1,
      step_key: "workflow_graph",
      step_type: "workflow_graph",
      title: "Workflow Graph",
      status: "completed",
      subtitle: null,
      logs: "",
      config_json: JSON.stringify({
        workflow_name: "Feature Delivery",
        graph: { nodes: [], edges: [], loop_groups: [] },
        node_step_keys: {},
        step_node_keys: {},
      }),
      started_at: "2026-11-28T10:00:00Z",
      completed_at: "2026-11-28T10:00:01Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const seed = createPopulatedSeed({
      tasks: [taskWithWorkflow, taskWithoutWorkflowName],
      stepsByTask: {
        1: [graphStep, ...createTaskSteps(1)],
        2: createTaskSteps(2),
      },
      dialogResult: "/tmp/workflow_execution_feature_delivery_1.json",
    });

    await app.boot(seed);

    // 1) Active task with workflow_name: triggers save dialog with workflow_name defaultPath and exports
    await app.sidebar.selectTask("#123");
    await app.taskHeader.exportTask();

    await expect
      .poll(async () => (await app.getCalls("export_task_execution")).length)
      .toBe(1);

    const saveCalls = await app.getCalls("plugin:dialog|save");
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0].args.options).toEqual({
      title: "Export Workflow Execution",
      defaultPath: "workflow_execution_feature_delivery_1.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    const exportCalls = await app.getCalls("export_task_execution");
    expect(exportCalls[0].args).toEqual({
      taskId: 1,
      outputPath: "/tmp/workflow_execution_feature_delivery_1.json",
    });
    await expect(app.toast.root).toContainText("Workflow execution exported.");

    // 2) Cancel save dialog: cleanly aborts without calling export_task_execution
    await app.setDialogResult(null);
    await app.taskHeader.exportTask();
    await expect
      .poll(async () => (await app.getCalls("plugin:dialog|save")).length)
      .toBe(2);
    expect(await app.getCalls("export_task_execution")).toHaveLength(1);

    // 3) Archive task 2 (without workflow_name): Export stays available and falls back to sanitized issue_key
    await app.sidebar.selectTask("SF-202");
    await app.taskHeader.archiveTask();
    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await app.setDialogResult("/tmp/workflow_execution_sf-202_2.json");
    await app.taskHeader.exportTask();

    await expect
      .poll(async () => (await app.getCalls("export_task_execution")).length)
      .toBe(2);
    const allSaveCalls = await app.getCalls("plugin:dialog|save");
    expect(allSaveCalls[2].args.options.defaultPath).toBe(
      "workflow_execution_sf-202_2.json",
    );

    // 4) Export failure displays error banner in TaskView and logs failure
    await app.failCommand("export_task_execution", "Disk full", { once: true });
    await app.taskHeader.exportTask();
    await expect(app.page.getByText("Disk full")).toBeVisible();
    const logCalls = await app.getCalls("write_frontend_log");
    expect(
      logCalls.some(
        (c) =>
          c.args?.level === "error" &&
          c.args?.message === "Failed to export workflow execution",
      ),
    ).toBe(true);
  });

  test("Open in VS Code icon button launches code CLI for task worktree when available, handles errors, and hides when unavailable or archived", async ({
    app,
    openAppPage,
  }) => {
    const worktree1 =
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect";
    const task1 = createTask({
      id: 1,
      issue_key: "SF-101",
      worktree_path: `  ${worktree1}  `,
    });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Second task",
      worktree_name: "feat-SF-202",
      worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202",
      updated_at: "2026-11-28T09:30:00Z",
    });

    await app.boot(
      createPopulatedSeed({
        vscodeAvailable: true,
        tasks: [task1, task2],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
        },
      }),
    );

    await expect(app.taskHeader.worktreePath).toBeVisible();
    await expect(app.taskHeader.openVscodeButton).toBeVisible();
    await expect(app.taskHeader.openVscodeButton).toHaveAttribute(
      "aria-label",
      "Open in VS Code",
    );
    await expect(app.taskHeader.openVscodeButton).toHaveAttribute(
      "title",
      "Open in VS Code",
    );
    await expect(app.taskHeader.openVscodeButton).toHaveAttribute(
      "data-variant",
      "ghost",
    );

    await app.taskHeader.openInVscode();
    await expect
      .poll(async () => (await app.getCalls("open_project_in_vscode")).length)
      .toBe(1);
    expect((await app.getCalls("open_project_in_vscode"))[0].args).toEqual({
      path: worktree1,
    });
    expect((await app.getMockState()).openedVscodePaths).toContain(worktree1);
    await expect(app.taskHeader.vscodeError).toHaveCount(0);

    // Launch failure shows alert; switching task clears it
    await app.failCommand(
      "open_project_in_vscode",
      `Folder does not exist: ${worktree1}`,
      { once: true },
    );
    await app.taskHeader.openInVscode();
    await expect(app.taskHeader.vscodeError).toContainText(
      `Folder does not exist: ${worktree1}`,
    );

    await app.sidebar.selectTask("SF-202");
    await expect(app.taskHeader.vscodeError).toHaveCount(0);

    // Retry after failure clears error on success
    await app.sidebar.selectTask("SF-101");
    await app.failCommand("open_project_in_vscode", "VS Code failed", {
      once: true,
    });
    await app.taskHeader.openInVscode();
    await expect(app.taskHeader.vscodeError).toContainText("VS Code failed");
    await app.taskHeader.openInVscode();
    await expect(app.taskHeader.vscodeError).toHaveCount(0);

    // Archiving a task hides the button
    await app.sidebar.selectTask("SF-202");
    await app.taskHeader.archiveTask();
    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await expect(app.taskHeader.openVscodeButton).toHaveCount(0);

    // When code CLI is unavailable, the button is hidden for active tasks too
    const appUnavailable = await openAppPage();
    await appUnavailable.boot(
      createPopulatedSeed({
        vscodeAvailable: false,
      }),
    );
    await expect(appUnavailable.taskHeader.worktreePath).toBeVisible();
    await expect(appUnavailable.taskHeader.openVscodeButton).toHaveCount(0);
  });
});
